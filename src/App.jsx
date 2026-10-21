import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import {
  Home, Search, Sparkles, MessageCircle, Bell, User,
  Heart, MessageSquare, Share2, Bookmark, Repeat2, MoreHorizontal,
  Sun, Moon, BadgeCheck, Play, Plus, Mic, Image as ImageIcon,
  ChevronLeft, Send, Camera, Phone, Video, Check, CheckCheck,
  Paperclip, X, Square, TrendingUp, Hash, UserPlus, Settings,
  ChevronRight, ShieldCheck, Lock, Eye, Ban, VolumeX,
  AtSign, Film, Globe, Accessibility, Database, Link2,
  Megaphone, Sliders, MapPin, CreditCard, Crown, Briefcase,
  HelpCircle, Flag, BookOpen, FileText, Info, RefreshCcw, Palette,
  LogOut, UserX, Trash2, AlertTriangle, Mail, Radio, Gift, Users, Edit3,
  BarChart2, FileType, Smile, Contact, Navigation, Clock, MoreVertical,
  ShieldOff, EyeOff, CornerUpRight, Pencil, Copy, Wand2, Clapperboard, SlidersHorizontal, Download, RotateCcw, Smartphone, CheckCircle2,
  Fingerprint, Loader2, Pause
} from "lucide-react";
import { Room, RoomEvent, Track } from "livekit-client";
import MediaFiltersPanel, { FilteredMediaExport } from "./mediaFilters.jsx";
import { MEDIA_FILTERS } from "./mediaFilterCatalog.js";
import VideoTemplateLibrary from "./VideoTemplateLibrary.jsx";
import { VIDEO_TEMPLATE_CATEGORIES, VIDEO_TEMPLATES } from "./videoTemplateCatalog.js";
import splashArtwork from "./assets/splash.jpg";

async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    credentials: "include",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

async function authResponseJson(response) {
  const body = await response.text();
  if (!body) {
    const message = response.status === 502 || response.status === 503
      ? "The sign-in server is unavailable. Restart the app with `npm run dev` and try again."
      : `The sign-in server returned an empty response (HTTP ${response.status}).`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  try {
    return JSON.parse(body);
  } catch {
    const error = new Error(
      response.status === 502 || response.status === 503
        ? "The sign-in server is unavailable. Restart the app with `npm run dev` and try again."
        : `The sign-in server returned an invalid response (HTTP ${response.status}).`,
    );
    error.status = response.status;
    throw error;
  }
}

function relativeTime(timestamp) {
  const elapsed = Math.max(0, Date.now() - timestamp);
  if (elapsed < 60_000) return "now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`;
  return `${Math.floor(elapsed / 86_400_000)}d`;
}

function loadMediaImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (!src.startsWith("data:")) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("This media could not be loaded for watermark export."));
    image.src = src;
  });
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function readMediaAsDataUrl(source) {
  if (typeof source !== "string" || !source) throw new Error("Media is unavailable.");
  const response = await fetch(source);
  if (!response.ok) throw new Error(`Media download failed (HTTP ${response.status}).`);
  const blob = await response.blob();
  if (!blob.size || blob.size > 8 * 1024 * 1024) throw new Error("Media must be between 1 byte and 8 MB to save.");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Media could not be read."));
    reader.onerror = () => reject(new Error("Media could not be read."));
    reader.readAsDataURL(blob);
  });
}

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Media could not be read."));
    reader.onerror = () => reject(new Error("Media could not be read."));
    reader.readAsDataURL(blob);
  });
}

async function prepareImageUpload(file, dataSaver = false) {
  if (!dataSaver || !["image/jpeg", "image/png"].includes(file.type) || typeof createImageBitmap !== "function") {
    return readBlobAsDataUrl(file);
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= 450 * 1024) return readBlobAsDataUrl(file);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not prepare the photo for upload.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const compressed = await new Promise((resolve, reject) => canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("The photo could not be compressed.")),
      "image/webp",
      0.78,
    ));
    return readBlobAsDataUrl(compressed.type === "image/webp" && compressed.size < file.size ? compressed : file);
  } finally {
    bitmap.close();
  }
}

async function downloadMediaToDevice(source, label) {
  if (typeof source !== "string" || !source) throw new Error("Media is unavailable.");
  const response = await fetch(source);
  if (!response.ok) throw new Error(`Media download failed (HTTP ${response.status}).`);
  const blob = await response.blob();
  if (!blob.size) throw new Error("The downloaded file is empty.");
  const safeName = (label || "converse-media").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 100) || "converse-media";
  const extension = blob.type === "video/mp4" ? ".mp4"
    : blob.type === "video/webm" ? ".webm"
      : blob.type === "image/png" ? ".png"
        : blob.type === "image/jpeg" ? ".jpg"
          : blob.type === "image/webp" ? ".webp"
            : blob.type === "image/gif" ? ".gif" : "";
  saveBlob(blob, /\.[a-z0-9]{2,5}$/i.test(safeName) ? safeName : `${safeName}${extension}`);
}

function openTemplateDraftDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("Draft storage is not supported by this browser."));
      return;
    }
    const request = window.indexedDB.open("converse-video-template-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("The draft database could not be opened."));
  });
}

async function storeTemplateDraft(draft) {
  const database = await openTemplateDraftDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction("drafts", "readwrite");
      transaction.objectStore("drafts").put(draft, "latest");
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("The video-template draft could not be saved."));
      transaction.onabort = () => reject(transaction.error || new Error("The video-template draft could not be saved."));
    });
  } finally {
    database.close();
  }
}

async function loadTemplateDraft() {
  const database = await openTemplateDraftDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction("drafts", "readonly").objectStore("drafts").get("latest");
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("The video-template draft could not be loaded."));
    });
  } finally {
    database.close();
  }
}

function playVideoEndSound() {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) return;
  const context = new AudioContextConstructor();
  const oscillator = context.createOscillator();
  const volume = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(660, context.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(520, context.currentTime + 0.14);
  volume.gain.setValueAtTime(0.0001, context.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.035, context.currentTime + 0.02);
  volume.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.17);
  oscillator.connect(volume);
  volume.connect(context.destination);
  oscillator.onended = () => context.close();
  oscillator.start();
  oscillator.stop(context.currentTime + 0.18);
}

function drawCreatorWatermark(ctx, width, height, username, mark) {
  const footerHeight = Math.min(height, Math.max(30, Math.round(height * 0.085)));
  const footerTop = height - footerHeight;
  const gradient = ctx.createLinearGradient(0, footerTop, 0, height);
  gradient.addColorStop(0, "rgba(0,0,0,0)");
  gradient.addColorStop(0.22, "rgba(0,0,0,0.42)");
  gradient.addColorStop(1, "rgba(0,0,0,0.78)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, footerTop, width, footerHeight);

  const inset = Math.max(8, Math.round(width * 0.035));
  const markHeight = Math.min(Math.round(footerHeight * 0.7), Math.max(18, Math.round(width * 0.09)));
  const markWidth = Math.min(Math.round(mark.width * markHeight / mark.height), Math.round(width * 0.18));
  const left = inset;
  ctx.drawImage(mark, left, footerTop + Math.round((footerHeight - markHeight) / 2), markWidth, markHeight);

  const fontSize = Math.max(10, Math.min(Math.round(footerHeight * 0.32), Math.round(width * 0.04)));
  ctx.fillStyle = "#F2F4F8";
  ctx.font = `600 ${fontSize}px Inter, Arial, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.fillText(`@${username.replace(/^@/, "")}`, left + markWidth + Math.round(width * 0.018), footerTop + footerHeight / 2, Math.max(0, width - left - markWidth - inset * 2));
}

function originalCreatorUsername(content) {
  return content?.username || content?.creator?.username || content?.user?.username ||
    (typeof content?.user === "string" ? content.user : "");
}

async function downloadWithCreatorWatermark(src, username, isVideo, filename = "converse-media") {
  if (!src || typeof src !== "string") throw new Error("This post has no downloadable media.");
  if (typeof username !== "string" || !username.trim()) throw new Error("The original creator username is unavailable, so this media cannot be watermarked safely.");
  const creatorUsername = username.trim().replace(/^@/, "");
  const safeUsername = username.replace(/[^a-z0-9_.-]/gi, "_") || "creator";
  if (!isVideo) {
    const image = await loadMediaImage(src);
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("This image has invalid dimensions.");
    const imageScale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight), Math.sqrt(16_000_000 / (image.naturalWidth * image.naturalHeight)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * imageScale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * imageScale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image export is not supported in this browser.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    drawCreatorWatermark(ctx, canvas.width, canvas.height, creatorUsername, await loadMediaImage("/brand-mark.png"));
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      (result) => result ? resolve(result) : reject(new Error("The watermarked image could not be exported.")),
      "image/jpeg",
      0.94,
    ));
    saveBlob(blob, `${safeUsername}-${filename}.jpg`);
    return;
  }

  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error("Watermarked video downloads are not supported by this browser.");
  }
  const video = document.createElement("video");
  video.playsInline = true;
  video.preload = "auto";
  if (!src.startsWith("data:")) video.crossOrigin = "anonymous";
  video.src = src;
  await new Promise((resolve, reject) => {
    video.onloadeddata = resolve;
    video.onerror = () => reject(new Error("This video could not be loaded for watermark export."));
    video.load();
  });
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("This video has no valid duration.");

  const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Video export is not supported in this browser.");
  const mark = await loadMediaImage("/brand-mark.png");
  const mimeType = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ]
    .find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error("This browser cannot encode a watermarked video.");
  const videoStream = canvas.captureStream(30);
  const captureAudio = video.captureStream || video.mozCaptureStream;
  const sourceStream = captureAudio?.call(video);
  sourceStream?.getAudioTracks().forEach((track) => videoStream.addTrack(track));
  let recorder;
  try {
    recorder = new MediaRecorder(videoStream, { mimeType, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 128_000 });
  } catch (error) {
    videoStream.getTracks().forEach((track) => track.stop());
    sourceStream?.getTracks().forEach((track) => track.stop());
    throw new Error(`This browser could not start a watermarked video export: ${error.message}`);
  }
  const chunks = [];
  const stopped = new Promise((resolve, reject) => {
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = () => reject(new Error("The watermarked video export failed."));
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });
  const stoppedResult = stopped.then((blob) => ({ blob }), (error) => ({ error }));
  let animationFrame = 0;
  let exportError = null;
  const drawFrame = () => {
    try {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      drawCreatorWatermark(ctx, canvas.width, canvas.height, creatorUsername, mark);
      if (video.ended) {
        if (recorder.state !== "inactive") recorder.stop();
        return;
      }
      animationFrame = requestAnimationFrame(drawFrame);
    } catch (error) {
      exportError = error;
      if (recorder.state !== "inactive") recorder.stop();
    }
  };
  let timeout;
  let playbackError = null;
  let recorderStarted = false;
  try {
    recorder.start(1000);
    recorderStarted = true;
    drawFrame();
    await new Promise((resolve, reject) => {
      timeout = window.setTimeout(() => reject(new Error("Video export timed out before the video finished.")), (video.duration + 30) * 1000);
      video.onended = resolve;
      video.onerror = () => reject(new Error("Playback failed while exporting the watermarked video."));
      video.currentTime = 0;
      video.play().catch(() => {
        reject(new Error("Allow video playback to export a watermarked download."));
      });
    });
    if (exportError) throw new Error(`The video could not be watermarked: ${exportError.message}`);
  } catch (error) {
    playbackError = error;
  } finally {
    window.clearTimeout(timeout);
    cancelAnimationFrame(animationFrame);
    if (recorder.state !== "inactive") recorder.stop();
    video.pause();
    video.removeAttribute("src");
    video.load();
    sourceStream?.getTracks().forEach((track) => track.stop());
  }
  if (!recorderStarted) {
    videoStream.getTracks().forEach((track) => track.stop());
    throw playbackError;
  }
  const { blob, error: recorderError } = await stoppedResult;
  videoStream.getTracks().forEach((track) => track.stop());
  if (playbackError) throw playbackError;
  if (recorderError) throw recorderError;
  if (exportError) throw new Error(`The video could not be watermarked: ${exportError.message}`);
  if (!blob?.size) throw new Error("The watermarked video export was empty.");
  const extension = mimeType.startsWith("video/mp4") ? "mp4" : "webm";
  saveBlob(blob, `${safeUsername}-${filename}.${extension}`);
}

function personFromApi(user) {
  const seed = findPerson(user.username);
  return {
    ...seed,
    ...user,
    verified: user.verified || null,
    initials: user.initials || user.name?.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase() || user.username.slice(0, 2).toUpperCase(),
    grad: user.avatarGrad || seed.grad,
    avatarImage: user.avatarUrl || null,
    coverImage: user.coverUrl || null,
    coverGrad: user.coverGrad || ["#FF6A3D", "#3D7EFF"],
    followers: user.followers ?? 0,
    following: user.following ?? 0,
  };
}

function postFromApi(post) {
  const owner = personFromApi(post.user);
  const media = (post.media || []).map((item) => ({ ...item, dataUrl: item.url }));
  const firstMedia = media[0];
  return {
    ...post,
    userId: owner.id,
    user: owner.username,
    name: owner.name,
    initials: owner.initials,
    avatarGrad: owner.grad,
    avatarImage: owner.avatarImage,
    verified: owner.verified,
    sponsored: Boolean(post.sponsored),
    sponsorCampaignId: post.sponsorCampaignId,
    deliveryId: post.deliveryId,
    time: relativeTime(post.createdAt),
    likes: post.likes,
    comments: post.comments,
    liked: post.liked,
    tagged: post.tags || [],
    media,
    image: firstMedia && !firstMedia.isVideo ? firstMedia.dataUrl : null,
    video: firstMedia?.isVideo ? firstMedia.dataUrl : null,
    filterCss: firstMedia?.filter || "none",
    grad: ["#2b2118", "#5a3a22", "#FF9A56"],
  };
}

function messageFromApi(message, myUserId) {
  const payload = message.payload || {};
  const kind = message.kind === "image" ? "photo" : message.kind;
  return {
    id: message.id,
    from: message.senderId === myUserId ? "me" : "them",
    text: message.text,
    time: relativeTime(message.createdAt),
    status: "sent",
    edited: Boolean(message.editedAt),
    voted: message.voted || false,
    kind: kind === "text" ? undefined : kind,
    voice: kind === "voice",
    ...payload,
  };
}

/* ---------------------------------------------------------
   DESIGN TOKENS
   dark: near-black #0A0A0C, glass surfaces, warm orange accent
   light: white, same orange accent, soft glass
   type: Space Grotesk (display) + Inter (body/UI)
--------------------------------------------------------- */
const THEMES = {
  dark: {
    bg: "#0A0A0C",
    bgGradient: "radial-gradient(120% 90% at 50% -10%, #1a1410 0%, #0A0A0C 55%)",
    surface: "rgba(255,255,255,0.055)",
    surfaceBorder: "rgba(255,255,255,0.09)",
    surfaceStrong: "rgba(20,20,24,0.72)",
    text: "#F3F1EE",
    textDim: "#9A98A0",
    accent: "#FF6A3D",
    accent2: "#3FC7BE",
    divider: "rgba(255,255,255,0.07)",
    shadow: "0 20px 50px rgba(0,0,0,0.55)",
  },
  light: {
    bg: "#FBFAF8",
    bgGradient: "radial-gradient(120% 90% at 50% -10%, #fff3ea 0%, #FBFAF8 55%)",
    surface: "rgba(255,255,255,0.55)",
    surfaceBorder: "rgba(20,20,24,0.06)",
    surfaceStrong: "rgba(255,255,255,0.78)",
    text: "#17161B",
    textDim: "#6F6D76",
    accent: "#FF5A2B",
    accent2: "#1FA79C",
    divider: "rgba(20,20,24,0.07)",
    shadow: "0 20px 50px rgba(20,10,0,0.12)",
  },
};

const FONT_IMPORT = `@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap');`;

/* ---------------------------------------------------------
   CONVERSE BRAND ASSETS (the app itself, NOT the AI)
   CONVERSE_APP_LOGO  = app icon, shown on the sign-in screen
   CONVERSE_BOOT_LIGHT / CONVERSE_BOOT_DARK = boot (splash) artwork.
     Light mode boots on white, dark mode boots on black.
--------------------------------------------------------- */

/* ---------------------------------------------------------
   MARTIN-AI BRAND LOGO (used ONLY inside the AI feature) (Martin AI logo supplied by the owner, embedded as data URIs)
   MARTIN_AI_LOGO = full logo with wordmark + tagline (AI screen hero)
   MARTIN_AI_MARK = square crop of the "M" symbol only (small avatars, nav icon)
--------------------------------------------------------- */
const MARTIN_AI_LOGO = "data:image/jpeg;base64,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z+NTrrq/VF8ohR3jUV3uFOHiQRVdbLMzmGQDyucRnc7+1WVEAREQE6lqqmirYqujnlgqIXiSOWJ5Y5jhuCCNwR5hS5JHySukkc5z3Euc5xyST3yvlEBUU1bWUjZhS1M0InjMMvo3lvpGHGWuwd2nA2O2wUjO351BEBPmrKqopaemmqZpIadpbDG95c2MElxDQdmgkk7d1Ja4tOQSCoIgKirrauvrJauuqZqmokPM+aaQve4+ZcSSVTjY5ROyAq5LlWzW2G3zVdQ+kgc58UDpHGONzscxa3OATgZI64CUF0uNqqX1FsrqmjlfG6J0lPK6NzmOGHNJaQcEbEdCqREBEuLlc7HqK+6auQuGn7xcLXVhvKJ6GpfA/HlzMIOPYrWiAr7ve7vf7m+43q51lxrJPf1FZO+aR3yucSVQIiAqY7hWxW6a3x1k7KWZ7ZJYGyEMe5ueVzm5wSMnBPTJVMiICsN1uX1D+o3u+q+p/pvdPuT0rvRel5eXn5M8vNjbOM4VGiIAiIgBREQBERANkREAREQBERAEREAREQBERARUPkREAREQBERAEREAREQBERAEREAREQBERAEREAREQBERAEREAREQBERAEREARO6IAiIgCIiAIiIAiIgHZERAEUVBAEREAREQBERAEREAREQBD1REAREQBERAEREAREQBERAO6KPdQQBERAEUVBAEREAREQBERAEREARCiAIiiEBBEQdUARE7IAiHqnYoAiIgCInZAEREAREQBERAEREA7InZEARB1RAEQ9UQBEUT0QEERD1QBEHVB1QBO6IeqAd0QdUQBEQdUARD1UQgIIo91BAERAgCInkgCInYoAiIgHZERAETsiAdkREARPJRPRAQREHVARUEUfJAQRAiAIhTyQBFEKCAd0QIOqAIij2/EgIIiIAidkKAIidigCIiAJ3REAREQBEQ9UAREQH/2Q==";
const MARTIN_AI_MARK = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAEAAQADASIAAhEBAxEB/8QAHQABAAIDAQEBAQAAAAAAAAAAAAcIBQYJAwQBAv/EAEwQAAEDAgQEAgUGCAkNAAAAAAABAgMEBQYHESEIEjFBE1EJFDJSYSJCcaGktBUkM0VigZKzFiNkg4SRoqPwJTREY2ZygrHBwsTR0v/EAB0BAQACAgMBAQAAAAAAAAAAAAAHCAQGAQMFAgn/xAA/EQACAQIDBQQEDAUFAQAAAAAAAQIDBAUGESExQVFhBxJxsRNiobIUIiMyQlJygZHB0fAkNTaSwhU0Y4Lh8f/aAAwDAQACEQMRAD8A5VAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGyYcy5xHi2hdW2m1yVdI2VYFn52sYkiNRyt1cqJroqLp8T7hCVWap01rJ7ktrfgj4nONOLnN6Jb29y8TWwSFBkBj2qRFisPPr5VcH/2fWzhpzLkTVmFpn/7lRA7/AJPPReF362u3n/bL9Dy3jGGrY7mH98f1IyBIFz4f8xrPAs1Tgu8pGm6uipXSoif8GpodRTS0kz4po3xSsXlcyRqtc1fJUXdDBqUatF6VIuPitDNoXVC5WtCopLo0/I8wAdJlAAAAAAAAAAAAAA++w2C5You9La7RQVFyuNU9I4KSkiWSSR3k1qbqcpNvRHzKSinKT0SPgBOOcXCriDI3LXD2I8UVdPDdbvWPpvwPAqSOpWtj59ZJEXlV++nK3VE89dkg47KtKdGXdqLRmLaXlC+pemtpqUdWtVu2PR6feAAdRmAAAAAAAAAAAAAAAAu3wX2eG+ZF4mpZ2I9jr25em6KkEWip5KUkL7cAlP4uTuIl01/y45Ps8RoWdq87bCXWpScZRnBprY009jTN1yfCFXFoU6qTi1JNPammmmmjJU9IlDXSUjkSOdiryt6eI1O6f9U7fQbRaqlYlRF7GPzRsEkciVVMqxTxO8SORvVrk6KfBgXE8OKoJIZOWG7UqfjFOm3MnRJGp7q/Uu3kT72Z9oCzLaxscQl/ExWx/XS/yXHnv5kHdq/Z08uV5Ynh0dbWT2rf6Nv/AAfB8HsfAlex3JY3Nci6O802MRm1kHhXPezSx3KnZQX5Gfit8gjTx43dkk0/Kx+bV391UU/i3K+N7UU3ex1itVqKpLmI2dK6puFWOqZWSFzcYfWVzaTcZrc1+9q5p7Gcpsz8r8Q5RYtqsPYjolpK2H5bJG7xVEa+zLE75zF7L9KLoqKhqZ2FzXyUw1xB4LWxX5vq1ZCjn227RMR01DKqdU96NduZnReqaORFOWGb2T+JcksZ1WG8TUS01VGniQzx6uhqoVVeWaJ3zmLp9KLqioioqEA4rhc8OqtLbB7n+pZnKmaqOYaHcnpGvH50efWPTy/BvSQAeCb8AAAAAAAfTbLXWXu4U9Bb6Seurql6RQ01NGskkr1XRGtamqqq+SF+uHT0dDLbFTYkzcbrKmkkGFYZOndPW5Gr/dMXX3nJu0yra2q3VRU6S1Z42K4taYPbu4u5aJcOL6JftcysOQfCtjHPurbUUECWjDTHq2e/VrF8Bqp1bGnWV/6Ldk+crTpFk9kZgzIOzLS4aoee4ys5au81aI6rqfNFcnsM/QbonnzLub7PPSWqjhoqGnhoqKnYkUNNTxpHFExOjWtbojUTyQwFVdNV6kqYVgNK1SnJd6fPl4FW8x5wxDMMnRj8nQ+quP2nx8N3TiVk9JLV+sZa4NTXXS7z7/zCHPUvn6Quq9Yy3wn8LvN+4QoYaLmGPcxGpHw8kTt2fLTL9FdZe8wADWyRwAAAAAAAAAAAAAAAdB/R5weJkviR2nS/OTX+jxHPg6MejihSXI7FC6dMQO+7REa9oT7uAzfrR8zb8qT7mLU34+RJGOrWlTTyap2Kw4ugrsJX2G8Wp/gVtM/mY7TVHJ3a5O7VTZULgYnpPEZImhAGYdjbMyVVbqRXlfEqlnWhUpy0aaaa4Mn3GLGliNnKlWipRktGntTT3pm75bYzt+Y+HmXGi0hq41SOsolXV1PJ5fFq9Wr3T4opv9sjdG5EXqUfw/iu55R4yjvdsb4zV/i6qkcujKiLXdi+S90Xsui+ZeLBV/tWO8O0d8slQlVQ1Levz4np7Ub0+a9q7Kn6+iofoJlfNUMetFGq9K0Vt69V+fU/MXtDyZVyneudJN2038V/Vf1W/J8V1TNvtVU6Ll0MHnRlfhvPnBL8P4ki5JIuaSgucTUWeglVPbZ7zV0TmYuzk8lRFTLU8SxoKidWIqnu3NrSu04VFqmRHbXFazrxubWbjOO1NHJLN7KDEGS2L57Df6dEdp4lLWRarBVw66JLG7ui906tXVFRFQ0g6xZsYAw/m7haWw4jgc+DVZKWrhRPHopVTTxI1X9XM1dnImi7oipzTzaykvmT2KH2i8RI+KRFko6+FF8Gri10R7F+pWru1dlIjxrA6uFz76203ufLo/3tLU5VzXSx6l6KtpGvFbVwfWP5rh4GkgH61quXRE1VfI1gkE/CUsheG7GvERiL8HYXt+lFC5ErbvVaspKNq93v03d5Mbq5eydybOGfgQuGO30uIcw/HsWHXcssNravJW1reqc2v5Fi+a/KVOiJs46R4VobLgLDlHY8PW6ms9ppG8sNJSMRjG+a+aqvdy6qvdVI6xPOFtSr/ArBqpU3N/Rj+r8Ni4vgbPa4FcVKXwisu7Hhzf8A4aPw/cKmBeGO0tntcKXrFkkXJVYirY08ZdfaZC3dIWfBFVy/OcvRNoxJf0VzkRx6X3ESq12jvrI8vFzWVzlRxPmR7WVaiqtR6tlYe0OTdVw5H93K8cyr8owc9z11+UY+vrUjjdJI9GRt3c9y6In0mszYkilkVsC86e+vT9ROFK3UUQpSt3LciGuO6o9Yy3wwvld5f3CFIS5PGhMtRlph5yrqv4YkT7OU2IGzXHu4vVX2fdRaHIke7gdNdZe8wADUSQQAAAAAAAAAAAAAAAdKPRpU/i5DYtdp0xEqfZojmudN/Rix83D9jBf9o1T7LERl2jf09U+1D3kbHl6XdxGm/EmLENNqr0+oh7Gdr8Rkm25OWIIdXv2I0xPReI1+25XzCqzg0yztF+ko6FWcaYfRXPVG7r9Rp+Ref9RkBmrcKO4LLU4RuE7WXKkZ8pYl0TlqI099uu6fObqnkqTrimzI9zl5d/oKXZrweq5h3yLTTln/AO1CyOTsRqQr96nLSUVr7UQd2iYRb3uH+guYawm9H+D9q3p8zsTRNpLxaqS522pir7dVxNnpqqndzRzRuTVrmr5Kn+NTEXNixNd2KR8C3FZHl9cosvMYVaMwlcJV9Qrp3bWyocvRV7QvX2uzXLzbIri+GLbe6ke9NNNC1uDYpHEYp/S4o/OTMGAXGXb30FTbCW2Mua/VcURvdatY3KaBmFh2yZi4dnsOIKZaiikXnjmj08akl00SWJV6OTui7OTZeypt9/k5VeaFdK7w1Xc3WpQp16TpVY6xe9M4w/0lKpGtRk4yW1Nb0UtxRw+4ssGPIcM0tE67LWavoK+mbpBUxIu7+ZdmcvRyOXVq7L2Vbf8AD3wv4dyrfTXq+LBf8VM0ex7m81NSL/qmr7Tk99yfQidT3t2KloEkppkWahmXWSNF0c1ez2L2cn9S9F2MiuK5rJUQxST+swTtV0FU1FRsre/0OToreqL8NFWnvall/GMNh/BP+ElsbXztfqyfBctN/HkXq7KsZwfGfksR/wB5Hcn82SX0ori1xXDelpusBDiFF359+uup7OxArk9pdSILXipKjT5eqr5KbPQXB06oiKrlVURETzK/YBhrjcxWnEn3G406dtKS5GzV9zWVFTXqRnj/ADQsmBp4aOuqklvFSxZKa2RLrNI1EVeZfcbt7S9e2pE3EFxd27ArarD+EHw3XETVWOav1R9NRL3RO0kieXstXrquxV/KK51+Mc2m191rJrhcKmOeWWpqHq973ci9VX/CF4cvYjGwVCxpLWc2k+STfn5ewovmPA3idWte15aUoJtJb5aeS9r4cy0NbjS5Ypqknq3JFEi/IpYtUjZ/7X4qZ20Sq9Wprqa1T0HhOTbQ2ixx/LaTfSi1sZENyqcYaU1okRlxkRcmVeHVXqt5k+7oU5Locacfh5TYZVeq3mT7uhS8r/m164xW/wCvuomzIr72CU360/eYABp5IAAAAAAAAAAAAAAAAOmnoxJeTILF7VXriP8A8WI5lnSX0alR4WReK2+eIlX7LERn2i/0/V+1H3kbJl6PfxGmvHyLH3tqPe7uaPeqXnauxu1xk51U1y4Q86LsVmtJOGhZazekdCJb/akcrtig2esXgZt4lj92pRP7DTpPdbajkdt+s5x8RkfhZ2YsZ00qkT+w0nfIdf0l3Uj6n5oj/tAglh9J+uvdkRwi6F/+DTiddjix02W+K6vnvdFDyWWunfvVwtT/ADZyr1kYifIX5zU5erU1oAe1HWT26rhqqWaSnqIXtkilicrXsci6o5FTdFRURUUsBh99Uw+vGvT4b1zRWPHsEt8espWlfY98Xxi+D/VcUdU8WMWN70Isvcytc7fc88lM94M6cIrBcHtjxbbok9ej2RKlnRKhifFdEcidHLr0cmjEjFje/VCx9ndUr+1jcUXqn+9CtNOwr4bdSs7qOk4v8eq6PejVKyuVr13PvtF7ilgkoK9r5qCZUV7I10exydJI1Xo9P6lTZdl212veqPVTzonOdIhiXFKldQlb14qUJLRp7mjcbd1LaUbihJxnF6prY01xRudNcJcJVqNuNVCy3KxZ4ri53JFLEnV+/sqnRzV3Rdt9tYXzp4qq3ENLPh/CE0tBaX6sqLimrJ6pOitb3ZGv7Tu+ibE2xYLo8ycNVGG7vC6SiqVR0crPylPKnsyx/pJ3To5NUXsqUaxRZUw3iS6WpKuCvShqZKb1qmdzRTcjlbztXyXTUrrimSKGWr13NF6wn8zXfHmurXB8upYPDu0K5zPZfAKy7tWmvjtfS5NcteK59NhjF3JW4ZYPWM1qNmn+jVC/3akUkw8KTPEzhok/klT+7U9HAv5pbfbj5o8XH33cJun6kvItZUUSRu00MnZIf4xuwuMXK9T0tD0ZK0s9poyr8puVIjnjigSLKHCa6ac15m+7oUhLwcckniZPYQ76Xmb7uhR8rhmrX/V62vTyRPWQf5DT+1P32AAamSIAAAAAAAAAAAAAAADop6OKfw8lsUN1/P8Arp/RoznWdAvR41HhZR4mbr+fNfs7CN+0Fd7Aai9aPvI2/KkO/i1NdH5FqKqXmcY6VnOnQ9VlSR257Mj5+xV9fFRYqPyaMFVUPMi6p2OZHE6zw8+cZN8qxE/u2HVSenjjhfLM9sULGq58j10a1qJqqqvZETVTkXnDiyHHWaOKL9Tb0tdcJZYF84ubRi/sohM3Zqp1L2vUS+Koafe2mvJkaZ+uYztKNHXb3tfuS0/M08AFgiETL4SxXcsE4gor1aahaaupX87HdUVOitcndqpqip3RS6mHcc2/NLCcN7oESKT8nVUqrq6nm01VvxRerV7p8UUoobjldmPWZa4kZXQos9DMiRVlJrok0ev1OTq1ey/BVNyy3jrwmv6Oq/kZ7+nrL8+a+40zMmAxxakq1FfLQ3dV9V/lyfRsszX0yrMu2nwMnY7IjkfPO+OnpYWLJLPM5GsiYnVznLsiJ5nrV3jD/wDB9mKZbnFFh58fix1bk9r9BG9VfqipyJvqi9k1K05r5112YKrbaFj7XhyN/MyjR3y5lTo+ZU9pfJvst7aruspYvjNphFNVG1OclrFJ7+Tb4Lrx4Eb4Zht3i8vRU13Yx2Sk1u5rTjLpw46G5ZycRjrnRz4ZwdI+ltCosdVc0RWS1idFazuyJf2nd9E2IB6gEGX+IXGJV3XuZav2JckuCJnw7DbbC6CoW0dFxfFvm3xf/wAWwE0cIjPEznok/kdV+6UhcnHgzjSbPS3RqqIrqOrREXuvguUyMGfdxK3frx80YOY3pg92/wDjl5Mt3eIORzjF0c3hzJubPiakWNz9E2NJfN4UxaLXXaVetn6SmaRxn1CVGTuFl16XuVPs6FLS4PFxN42TeHF110vkn3ZCnxXTNq0xit93uosHkaPdwWEfWn7zAANPJAAAAAAAAAAAAAAAABfP0f8AN4eVeJE1/PSfuGFDC8nAbLyZZ4hTXreEXT+YYR9nqPewSa9aPmb1kqPexqmukvItdTyK95l/HprfRTVtdUQ0dFTsWWaoqJEjjjYnVznLsiJ5qRzjrNPDeUuHX3nElelNDukFNHo6oqX+5GzuvmuyJ3VCgOfnFBibPCqdRyOW0YWik56ezQP1a5U6Pmdt4j/p2TsidVg7A8qXmP1NY/EpLfN+UVxfsXFkrZizBbYQvRr41ThFeb5eZL3FXxmwYxt9fgrAbntssusNdenIrH1jO8cTV3bGvdy7uTbRE11p4OoLMYRg9pglsrWzjouLe9vm3z9nIgC+v6+I1nWuJav2LogAD2jzgAAD0dUyugbCsr1haquSNXLyoq9VRPM8wDnXU4003AAHByDbspceyZY5jWHEzIlnbb6lHywtXRZIlRWyNT4qxzkT46Gog7Kc5UpqpB6NPVfcdFejTuaU6NVaxkmmuaa0Z1RuNxtmL7BSXux1cdwtVbH4sFTEuzm+S+Tk6K1d0VFRSL7xrTzr23Kh5Q55Yhygr3+oSeu2aocjqu01Dl8GbtzJ7j9Oj0/Xqmxai2Y5sWaNjW62Ko5nMRFqKGTRJ6ZV7PROqeTk2X4LsWDy/mKhi1JUJvu1Vw59V+m9FcsRyxc5frN/PoN7JcukuT67n47DQuKKo8fJyxJ7t9f92KnlnuI6VXZS2liru2+v28vxYrCRTm7+cVfCPuol3J0e5hSj60vNgAGnG7gAAAAAAAAAAAAAAAn3I/iHocmMsL3Rw0brhiKruHjUsD0VIGN8JreeR3dEVF+Sm6+aIQEDzr/D6GJUfg9ytY6p6c9Nv4Ho2F/Xw2t8ItnpPRrXlqtPxM9jbHV8zEv894v9wluFdLtzPXRsbezGNTZrU7IhgQDNp04UYKnTSUVsSWxIwqlSdWbqVHq3vb3sAA7DrAAAAAAAAAAAAAAABk8OYlueE7tDcrTVyUVZF7Mka9UXq1U6K1e6LspjAfcJypyU4PRrc0fE4RqRcJrVPenuZLWY2b9FmBlxbre+ldR3qK5LU1EbE1hcng8nMxeqar81enZVQiUAyry8rX9V1671k0k3z0Whh2VlRw+l6GgtI6t6eIABhGeAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf/Z";

/* ---------------------------------------------------------
   MOCK DATA
--------------------------------------------------------- */
const STORIES = [
  { id: 1, name: "Your story", initials: "+", you: true, viewed: false, grad: ["#FF6A3D", "#FF3D6A"] },
  { id: 2, name: "mira.k", initials: "MK", viewed: false, grad: ["#3FC7BE", "#3D7EFF"] },
  { id: 3, name: "theo_b", initials: "TB", viewed: false, grad: ["#FF6A3D", "#FFC93D"] },
  { id: 4, name: "sana", initials: "S", viewed: true, grad: ["#8A7BFF", "#3FC7BE"] },
  { id: 5, name: "quinn", initials: "Q", viewed: false, grad: ["#FF3D9E", "#FF6A3D"] },
  { id: 6, name: "arlo", initials: "A", viewed: true, grad: ["#3FC7BE", "#3D7EFF"] },
  { id: 7, name: "nova", initials: "N", viewed: false, grad: ["#FFC93D", "#FF6A3D"] },
];

const POSTS = [
  {
    id: 1,
    user: "mira.k",
    verified: "green",
    time: "2h",
    type: "photo",
    caption: "sunrise ridge, four hours up, worth every step 🏔️",
    grad: ["#2b2118", "#5a3a22", "#FF9A56"],
    likes: "12.4K",
    comments: 284,
    initials: "MK",
    avatarGrad: ["#3FC7BE", "#3D7EFF"],
  },
  {
    id: 2,
    user: "theo_b",
    verified: null,
    time: "4h",
    type: "text",
    caption:
      "unpopular opinion: the best ideas show up in the shower, not at your desk. build your day around the moments your brain actually wanders.",
    likes: "3,208",
    comments: 96,
    initials: "TB",
    avatarGrad: ["#FF6A3D", "#FFC93D"],
  },
  {
    id: 3,
    user: "studio.nova",
    verified: "purple",
    time: "6h",
    type: "poll",
    caption: "what should we prototype next?",
    poll: [
      { label: "Voice-first journaling app", pct: 61 },
      { label: "AI trip planner", pct: 39 },
    ],
    likes: "8,910",
    comments: 512,
    initials: "SN",
    avatarGrad: ["#FFC93D", "#FF6A3D"],
  },
  {
    id: 4,
    user: "sana",
    verified: "red",
    time: "9h",
    type: "carousel",
    caption: "three shots from the coffee crawl today ☕️ swipe →",
    grad: ["#2a1c14", "#6b3f22", "#c98a4b"],
    likes: "45.1K",
    comments: 1032,
    initials: "S",
    avatarGrad: ["#8A7BFF", "#3FC7BE"],
  },
  {
    id: 5,
    user: "arlo",
    verified: null,
    time: "1d",
    type: "video",
    caption: "60 seconds of the harbor at golden hour",
    grad: ["#0f1f2e", "#1c4f63", "#3FC7BE"],
    likes: "22.7K",
    comments: 640,
    initials: "A",
    avatarGrad: ["#3FC7BE", "#3D7EFF"],
  },
];

const SEARCH_PEOPLE = [
  { username: "mira.k", name: "Mira Kondo", initials: "MK", grad: ["#3FC7BE", "#3D7EFF"], verified: null, followers: "84.2K", following: "612", bio: "trail runner · sunrise chaser 🏔️" },
  { username: "theo_b", name: "Theo Brandt", initials: "TB", grad: ["#FF6A3D", "#FFC93D"], verified: null, followers: "312K", following: "1,204", bio: "writing about ideas that show up in the shower" },
  { username: "studio.nova", name: "Studio Nova", initials: "SN", grad: ["#FFC93D", "#FF6A3D"], verified: "purple", followers: "5.6M", following: "89", bio: "we build things people didn't know they needed" },
  { username: "sana", name: "Sana Reyes", initials: "S", grad: ["#8A7BFF", "#3FC7BE"], verified: "red", followers: "3.1M", following: "340", bio: "coffee crawl enthusiast ☕️ · Brooklyn" },
  { username: "arlo", name: "Arlo Fenn", initials: "A", grad: ["#3FC7BE", "#3D7EFF"], verified: null, followers: "9,410", following: "455", bio: "golden hour, every time" },
  { username: "quinn.codes", name: "Quinn Ortiz", initials: "Q", grad: ["#FF3D9E", "#FF6A3D"], verified: "green", followers: "1.2M", following: "212", bio: "building in public · open source" },
  { username: "nova.travels", name: "Nova Reid", initials: "N", grad: ["#FFC93D", "#FF6A3D"], verified: null, followers: "220K", following: "890", bio: "38 countries and counting ✈️" },
];

function findPerson(username, fallback) {
  const found = SEARCH_PEOPLE.find((p) => p.username === username);
  if (found) return found;
  return {
    username,
    name: fallback?.name || username,
    initials: fallback?.initials || username.slice(0, 2).toUpperCase(),
    grad: fallback?.grad || ["#8A7BFF", "#3FC7BE"],
    verified: fallback?.verified || null,
    followers: fallback?.followers || "—",
    following: fallback?.following || "—",
    bio: fallback?.bio || "",
  };
}


const TRENDING_TAGS = [
  { tag: "buildinpublic", posts: "128K" },
  { tag: "sunrisehike", posts: "64.3K" },
  { tag: "coffeecrawl", posts: "41.7K" },
  { tag: "martinai", posts: "302K" },
  { tag: "goldenhour", posts: "89.1K" },
];

const SETTINGS_GROUPS = [
  {
    title: "Account",
    items: [
      { key: "account_info", label: "Account information", icon: User },
      { key: "profile_settings", label: "Profile settings", icon: Sliders },
      { key: "username", label: "Username", icon: AtSign },
      { key: "email", label: "Email address", icon: Mail },
      { key: "phone", label: "Phone number", icon: Phone },
      { key: "password", label: "Password", icon: Lock },
      { key: "2fa", label: "Two-factor authentication (2FA)", icon: ShieldCheck, kind: "toggle2fa" },
      { key: "login_activity", label: "Login activity", icon: RefreshCcw },
      { key: "switch_account", label: "Switch account", icon: UserPlus },
      { key: "account_status", label: "Account status", icon: Info },
    ],
  },
  {
    title: "Privacy & Security",
    items: [
      { key: "security_settings", label: "Security settings", icon: ShieldCheck },
      { key: "privacy_settings", label: "Privacy settings", icon: Lock },
      { key: "audience_visibility", label: "Audience and visibility controls", icon: Eye },
      { key: "follow_requests", label: "Follow requests", icon: UserPlus },
      { key: "blocked", label: "Blocked accounts", icon: Ban },
      { key: "muted", label: "Muted accounts", icon: VolumeX },
      { key: "restricted", label: "Restricted accounts", icon: UserX },
      { key: "e2e", label: "End-to-end encryption", icon: Lock },
      { key: "activity_log", label: "Activity log", icon: RefreshCcw },
    ],
  },
  {
    title: "Notifications & Messaging",
    items: [
      { key: "notifications", label: "Notification settings", icon: Bell },
      { key: "messaging", label: "Messaging settings", icon: MessageCircle },
      { key: "tag_mention", label: "Tag and mention controls", icon: AtSign },
      { key: "comment_controls", label: "Comment controls", icon: MessageSquare },
      { key: "story_settings", label: "Story settings", icon: Film },
      { key: "reels_settings", label: "Reels / video settings", icon: Play },
    ],
  },
  {
    title: "Content & Display",
    items: [
      { key: "content_prefs", label: "Content preferences", icon: Sliders },
      { key: "language", label: "Language", icon: Globe },
      { key: "accessibility", label: "Accessibility options", icon: Accessibility },
      { key: "theme", label: "Theme", icon: Sun },
      { key: "data_usage", label: "Data usage", icon: Database },
    ],
  },
  {
    title: "Connections & Ads",
    items: [
      { key: "linked_accounts", label: "Linked accounts", icon: Link2 },
      { key: "connected_apps", label: "Connected apps and websites", icon: Link2 },
      { key: "ad_prefs", label: "Ad preferences", icon: Megaphone },
      { key: "personalization", label: "Personalization settings", icon: Sliders },
      { key: "location", label: "Location settings", icon: MapPin },
    ],
  },
  {
    title: "Payments & Creator",
    items: [
      { key: "payment_methods", label: "Payment methods", icon: CreditCard },
      { key: "subscription", label: "Subscription / Premium", icon: Crown },
      { key: "verification", label: "Verification", icon: BadgeCheck },
      { key: "promotions", label: "Promote your content", icon: Megaphone },
      { key: "creator_tools", label: "Creator / business tools", icon: Briefcase },
    ],
  },
  {
    title: "Your Data",
    items: [
      { key: "download_data", label: "Download your data", icon: Database },
      { key: "data_privacy", label: "Data and privacy", icon: FileText },
    ],
  },
  {
    title: "Support & About",
    items: [
      { key: "help_center", label: "Help Center", icon: HelpCircle },
      { key: "report_problem", label: "Report a problem", icon: Flag },
      { key: "guidelines", label: "Community guidelines", icon: BookOpen },
      { key: "terms", label: "Terms of Service", icon: FileText },
      { key: "privacy_policy", label: "Privacy Policy", icon: FileText },
      { key: "about", label: "About", icon: Info },
    ],
  },
];

const NOTIFS_INITIAL = [
  { id: 1, type: "like", name: "mira.k", initials: "MK", grad: ["#3FC7BE", "#3D7EFF"], text: "liked your photo", time: "4m", unread: true, group: "New", thumb: ["#2b2118", "#5a3a22", "#FF9A56"] },
  { id: 2, type: "comment", name: "theo_b", initials: "TB", grad: ["#FF6A3D", "#FFC93D"], text: 'commented: "this is so real"', time: "22m", unread: true, group: "New" },
  { id: 3, type: "follow", name: "quinn.codes", initials: "Q", grad: ["#FF3D9E", "#FF6A3D"], text: "started following you", time: "1h", unread: true, group: "New" },
  { id: 4, type: "mention", name: "nova.travels", initials: "N", grad: ["#FFC93D", "#FF6A3D"], text: "mentioned you in a comment", time: "3h", unread: false, group: "New" },
  { id: 5, type: "system", name: "Converse", initials: "CV", grad: ["#FF6A3D", "#FF3D6A"], text: "Your post reached 10K likes 🎉", time: "5h", unread: false, group: "New" },
  { id: 6, type: "like", name: "sana", initials: "S", grad: ["#8A7BFF", "#3FC7BE"], text: "liked your carousel", time: "Yesterday", unread: false, group: "Earlier", thumb: ["#2a1c14", "#6b3f22", "#c98a4b"] },
  { id: 7, type: "follow", name: "arlo", initials: "A", grad: ["#3FC7BE", "#3D7EFF"], text: "started following you", time: "Yesterday", unread: false, group: "Earlier" },
  { id: 8, type: "comment", name: "studio.nova", initials: "SN", grad: ["#FFC93D", "#FF6A3D"], text: 'replied to your comment: "haha exactly"', time: "2d", unread: false, group: "Earlier" },
];

function filterAtIntensity(css, intensity) {
  if (!css || css === "none") return "none";
  const amount = Math.max(0, Math.min(100, intensity)) / 100;
  return css.replace(/([a-z-]+)\((-?[\d.]+)(deg|px)?\)/g, (_match, name, rawValue, unit = "") => {
    const value = Number(rawValue);
    const neutral = ["brightness", "contrast", "saturate"].includes(name) ? 1 : 0;
    return `${name}(${(neutral + (value - neutral) * amount).toFixed(3)}${unit})`;
  });
}

const CHAT_BACKGROUND_THEMES = [
  { id: "default", name: "Midnight", background: "linear-gradient(180deg, #12131b, #20202b)" },
  { id: "galaxy", name: "Galaxy", background: "radial-gradient(ellipse at 15% 18%, #563c91, transparent 43%), radial-gradient(ellipse at 85% 78%, #174e79, transparent 42%), #090b1b" },
  { id: "aurora", name: "Aurora", background: "radial-gradient(ellipse at 15% 0%, #1f806c, transparent 45%), radial-gradient(ellipse at 90% 30%, #5553a5, transparent 42%), #101824" },
  { id: "forest", name: "Forest", background: "radial-gradient(ellipse at 90% 10%, #436b43, transparent 45%), linear-gradient(150deg, #13251f, #1a342c)" },
  { id: "ocean", name: "Ocean", background: "radial-gradient(ellipse at 15% 10%, #2b728d, transparent 46%), linear-gradient(160deg, #102331, #152d4b)" },
  { id: "sunset", name: "Sunset", background: "radial-gradient(ellipse at 90% 0%, #a65264, transparent 42%), linear-gradient(155deg, #4d2938, #26223c)" },
  { id: "desert", name: "Desert", background: "radial-gradient(ellipse at 80% 0%, #9b6842, transparent 45%), linear-gradient(160deg, #3b2a25, #29232a)" },
  { id: "city", name: "City lights", background: "radial-gradient(ellipse at 15% 0%, #23517d, transparent 40%), radial-gradient(ellipse at 88% 85%, #7b405d, transparent 42%), #131522" },
  { id: "blossom", name: "Blossom", background: "radial-gradient(ellipse at 15% 15%, #8d5275, transparent 42%), linear-gradient(150deg, #3d2b43, #282b43)" },
];

const CHAT_BUBBLE_SHAPES = [
  { id: "soft", label: "Soft", radius: 18 },
  { id: "round", label: "Pill", radius: 26 },
  { id: "square", label: "Square", radius: 8 },
];

function readableTextColor(hex) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex || "");
  if (!match) return "#ffffff";
  const channels = match[1].match(/.{2}/g).map((channel) => parseInt(channel, 16) / 255);
  const luminance = channels.map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
  return luminance > 0.42 ? "#17171b" : "#ffffff";
}

const LOCATION_SUGGESTIONS = ["Lagos, Nigeria", "New York, NY", "Brooklyn, NY", "Tokyo, Japan", "Cape Town, South Africa", "London, UK", "Remote"];

const NAV_ITEMS = [
  { key: "home", label: "Home", icon: Home },
  { key: "search", label: "Search", icon: Search },
  { key: "ai", label: "Martin-AI", icon: Sparkles },
  { key: "chats", label: "Chats", icon: MessageCircle },
  { key: "notifs", label: "Alerts", icon: Bell },
  { key: "profile", label: "Profile", icon: User },
];

function messageMediaHistory(messages = []) {
  const urls = [];
  for (const message of messages) {
    const image = message.image || message.payload?.image;
    const video = message.video || message.payload?.video;
    const fileUrl = message.fileUrl || message.payload?.fileUrl;
    const fileName = message.fileName || message.payload?.fileName;
    if ((message.kind === "photo" || message.kind === "image") && image) urls.push({ kind: "Photo", label: fileName || "Shared photo", url: image });
    if (message.kind === "video" && video) urls.push({ kind: "Video", label: fileName || "Shared video", url: video });
    if (message.kind === "file" && fileUrl) urls.push({ kind: "Document", label: fileName || "Shared document", url: fileUrl });
    for (const attachment of message.attachments || []) {
      const mediaUrl = attachment.mediaUrl || attachment.dataUrl;
      if (attachment.generated && attachment.kind === "image" && mediaUrl) {
        urls.push({ kind: "Photo", label: attachment.prompt || "Generated image", url: mediaUrl });
      } else if (attachment.generated && attachment.kind === "video" && mediaUrl) {
        urls.push({ kind: "Video", label: attachment.prompt || "Generated video", url: mediaUrl });
      } else if (attachment.kind === "video" && mediaUrl) {
        urls.push({ kind: "Video", label: attachment.fileName || "Shared video", url: mediaUrl });
      } else if (attachment.kind === "image" && mediaUrl) {
        urls.push({ kind: "Photo", label: attachment.fileName || "Shared photo", url: mediaUrl });
      }
    }
    const text = message.text || message.content || "";
    const links = text.match(/https?:\/\/[^\s<>)\]]+/gi) || [];
    for (const url of links) urls.push({ kind: /\.(pdf|docx?|xlsx?|pptx?)(?:[?#]|$)/i.test(url) ? "Document" : "Link", label: url, url });
  }
  return [...new Map(urls.map((item) => [`${item.kind}:${item.url}`, item])).values()];
}

function MediaHistorySheet({ messages, savedMedia = [], onClose, onPreviewImage, onSaveMedia, onDownloadMedia, onRemoveSavedMedia, t }) {
  const [filter, setFilter] = useState("Media");
  const history = messageMediaHistory(messages);
  const savedItems = savedMedia.map((item) => ({
    id: item.id,
    kind: item.kind === "image" ? "Photo" : "Video",
    label: item.label,
    url: item.media?.dataUrl,
    saved: true,
  }));
  const categories = ["Media", "Docs", "Links", "Saved"];
  const filteredHistory = filter === "Saved" ? savedItems
    : history.filter((item) => filter === "Media" ? ["Photo", "Video"].includes(item.kind)
      : filter === "Docs" ? item.kind === "Document" : item.kind === "Link");
  return (
    <div role="dialog" aria-modal="true" aria-label="Media, documents and links" onClick={onClose} style={{ position: "absolute", inset: 0, zIndex: 100, background: "rgba(0,0,0,0.62)", display: "flex", alignItems: "flex-end" }}>
      <div onClick={(event) => event.stopPropagation()} style={{ width: "100%", maxHeight: "78%", overflowY: "auto", padding: "10px 18px calc(20px + env(safe-area-inset-bottom))", border: `1px solid ${t.surfaceBorder}`, borderRadius: "22px 22px 0 0", background: t.bg, color: t.text }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <strong style={{ font: "700 15px Inter, sans-serif" }}>Media, documents and links</strong>
          <button onClick={onClose} aria-label="Close history" style={{ border: 0, background: "none", color: t.text, cursor: "pointer" }}><X size={18} /></button>
        </div>
        <div role="tablist" aria-label="Chat content categories" style={{ display: "flex", gap: 7, overflowX: "auto", paddingBottom: 12 }}>
          {categories.map((category) => (
            <button key={category} role="tab" aria-selected={filter === category} onClick={() => setFilter(category)} style={{ padding: "7px 12px", borderRadius: 18, border: `1px solid ${filter === category ? t.accent : t.surfaceBorder}`, background: filter === category ? `${t.accent}20` : t.surface, color: filter === category ? t.accent : t.textDim, font: "600 11px Inter, sans-serif", cursor: "pointer" }}>
              {category}
            </button>
          ))}
        </div>
        {filteredHistory.length === 0 ? (
          <div style={{ padding: "24px 4px", color: t.textDim, font: "12px Inter, sans-serif", textAlign: "center" }}>{filter === "Saved" ? "Media you save privately will appear here." : `Shared ${filter.toLowerCase()} will appear here.`}</div>
        ) : (
          <div style={{ display: "grid", gap: 7 }}>
            {filteredHistory.map((item, index) => (
              <div key={`${item.url}-${item.id || index}`} style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 8, padding: 9, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, background: t.surface }}>
                <button onClick={() => item.kind === "Photo" ? onPreviewImage(item.url, item.label) : window.open(item.url, "_blank", "noopener,noreferrer")} aria-label={`Open ${item.kind.toLowerCase()}: ${item.label}`} style={{ minWidth: 0, flex: 1, display: "flex", alignItems: "center", gap: 9, padding: 0, border: 0, background: "none", color: t.text, textAlign: "left", cursor: "pointer" }}>
                  {item.kind === "Photo" ? <ImageIcon size={17} color={t.accent} /> : item.kind === "Video" ? <Clapperboard size={17} color={t.accent} /> : item.kind === "Document" ? <FileType size={17} color={t.accent} /> : <Link2 size={17} color={t.accent} />}
                  <span style={{ minWidth: 0, flex: 1, font: "12px Inter, sans-serif", overflowWrap: "anywhere" }}>{item.label}</span>
                  <span style={{ flexShrink: 0, color: t.textDim, font: "10px Inter, sans-serif" }}>{item.kind}</span>
                </button>
                {["Photo", "Video"].includes(item.kind) && !item.saved && (
                  <button onClick={() => onSaveMedia(item.kind === "Photo" ? "image" : "video", item.url, item.label)} aria-label={`Save ${item.kind.toLowerCase()} privately`} title="Save privately" style={{ border: 0, background: "none", color: t.textDim, cursor: "pointer", padding: 4 }}><Bookmark size={16} /></button>
                )}
                {item.url && <button onClick={() => onDownloadMedia(item.url, item.label)} aria-label={`Download ${item.kind.toLowerCase()}`} title="Download" style={{ border: 0, background: "none", color: t.textDim, cursor: "pointer", padding: 4 }}><Download size={16} /></button>}
                {item.saved && <button onClick={() => onRemoveSavedMedia(item.id)} aria-label="Remove from saved media" title="Remove saved media" style={{ border: 0, background: "none", color: "#FF6B6B", cursor: "pointer", padding: 4 }}><Trash2 size={16} /></button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CreateMenuSheet({ onClose, onChoose, t }) {
  const options = [
    { id: "reel", label: "Create a Reel", detail: "Record a video or make one from photos", icon: Clapperboard },
    { id: "new", label: "Photo or write-up", detail: "Take a photo, upload media or write a post", icon: ImageIcon },
  ];
  return (
    <div role="dialog" aria-modal="true" aria-label="Create content" onClick={onClose} style={{ position: "absolute", inset: 0, zIndex: 95, background: "rgba(0,0,0,0.58)", display: "flex", alignItems: "flex-end" }}>
      <div onClick={(event) => event.stopPropagation()} style={{ width: "100%", padding: "10px 18px calc(18px + env(safe-area-inset-bottom))", background: t.bg, border: `1px solid ${t.surfaceBorder}`, borderRadius: "22px 22px 0 0" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <strong style={{ color: t.text, font: "700 15px Inter, sans-serif" }}>Create</strong>
          <button onClick={onClose} aria-label="Close create menu" style={{ border: 0, background: "none", color: t.text, cursor: "pointer" }}><X size={18} /></button>
        </div>
        {options.map((option) => {
          const Icon = option.icon;
          return (
            <button key={option.id} onClick={() => onChoose(option.id)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 4px", border: 0, borderBottom: `1px solid ${t.divider}`, background: "none", textAlign: "left", cursor: "pointer" }}>
              <Icon size={19} color={t.accent} />
              <span style={{ display: "grid", gap: 3 }}>
                <span style={{ color: t.text, font: "600 13px Inter, sans-serif" }}>{option.label}</span>
                <span style={{ color: t.textDim, font: "11px Inter, sans-serif" }}>{option.detail}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const AUTO_REPLIES = [
  "haha true, wasn't expecting that",
  "omg yes let's do it",
  "one sec, checking now",
  "no way 😭",
  "sounds good, I'm in",
  "can't right now, later?",
  "wait send that again",
];

const CHATS_INITIAL = [
  {
    id: 1,
    name: "mira.k",
    initials: "MK",
    grad: ["#3FC7BE", "#3D7EFF"],
    online: true,
    typingNow: false,
    messages: [
      { id: 1, from: "them", text: "made it to the ridge just in time for sunrise", time: "9:02 AM", status: "read" },
      { id: 2, from: "me", text: "no way, send a pic when you're back in range", time: "9:04 AM", status: "read" },
      { id: 3, from: "them", text: "will do 🏔️", time: "9:05 AM", status: "read" },
    ],
  },
  {
    id: 2,
    name: "theo_b",
    initials: "TB",
    grad: ["#FF6A3D", "#FFC93D"],
    online: false,
    typingNow: false,
    messages: [
      { id: 1, from: "them", text: "your shower-thoughts post is unreasonably accurate", time: "Yesterday", status: "read" },
      { id: 2, from: "me", text: "lol it's basically my whole personality", time: "Yesterday", status: "read" },
    ],
  },
  {
    id: 3,
    name: "sana",
    initials: "S",
    grad: ["#8A7BFF", "#3FC7BE"],
    online: true,
    typingNow: false,
    messages: [
      { id: 1, from: "them", text: "coffee crawl round 2 this weekend?", time: "Mon", status: "read" },
      { id: 2, from: "me", text: "obviously. same three spots?", time: "Mon", status: "read" },
      { id: 3, from: "them", text: "plus the new place on 5th", time: "Mon", status: "delivered" },
    ],
  },
  {
    id: 4,
    name: "studio.nova",
    initials: "SN",
    grad: ["#FFC93D", "#FF6A3D"],
    online: false,
    typingNow: false,
    messages: [
      { id: 1, from: "them", text: "poll's closing soon, journaling app is winning", time: "Sun", status: "read" },
    ],
  },
];

/* ---------------------------------------------------------
   SMALL HELPERS
--------------------------------------------------------- */
function Avatar({ initials, grad, size = 40, ring, image, t }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        padding: ring ? 2.5 : 0,
        background: ring
          ? `conic-gradient(from 220deg, ${ring[0]}, ${ring[1]}, ${ring[0]})`
          : "transparent",
        flexShrink: 0,
      }}
    >
      <div
        style={{
          width: "100%",
          height: "100%",
          borderRadius: "50%",
          background: image ? `center / cover no-repeat url(${image})` : `linear-gradient(135deg, ${grad[0]}, ${grad[1]})`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#fff",
          fontFamily: "'Space Grotesk', sans-serif",
          fontWeight: 600,
          fontSize: size * 0.36,
          border: ring ? `2px solid ${t.bg}` : "none",
          boxSizing: "border-box",
        }}
      >
        {!image && initials}
      </div>
    </div>
  );
}

function ImagePreview({ image, title, onClose }) {
  const [zoom, setZoom] = useState(1);
  const touchDistance = useRef(null);
  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      onWheel={(event) => {
        event.preventDefault();
        setZoom((value) => Math.max(1, Math.min(4, value + (event.deltaY < 0 ? 0.15 : -0.15))));
      }}
      style={{ position: "fixed", inset: 0, zIndex: 120, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 24, background: "rgba(0,0,0,0.92)", animation: "convPreviewIn 180ms ease-out" }}
    >
      <button onClick={onClose} aria-label="Close image preview" style={{ position: "absolute", top: "max(16px, env(safe-area-inset-top))", right: 16, width: 42, height: 42, border: "1px solid rgba(255,255,255,0.3)", borderRadius: "50%", background: "rgba(255,255,255,0.12)", color: "#fff", fontSize: 22, cursor: "pointer" }}>×</button>
      <img
        src={image}
        alt={title}
        onClick={(event) => event.stopPropagation()}
        onTouchStart={(event) => {
          if (event.touches.length === 2) {
            const [first, second] = event.touches;
            touchDistance.current = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
          }
        }}
        onTouchMove={(event) => {
          if (event.touches.length !== 2 || !touchDistance.current) return;
          event.preventDefault();
          const [first, second] = event.touches;
          const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
          setZoom((value) => Math.max(1, Math.min(4, value * distance / touchDistance.current)));
          touchDistance.current = distance;
        }}
        onTouchEnd={() => { touchDistance.current = null; }}
        style={{ maxWidth: "min(100%, 1100px)", maxHeight: "82vh", objectFit: "contain", transform: `scale(${zoom})`, transition: "transform 180ms ease", borderRadius: 8, touchAction: "none" }}
      />
      <div style={{ color: "#fff", fontFamily: "'Inter', sans-serif", fontSize: 12, textShadow: "0 1px 3px #000" }}>{title} · {Math.round(zoom * 100)}% (scroll to zoom)</div>
    </div>
  );
}

function VerifiedDot({ kind }) {
  const colors = { paid: "#1D9BF0", identity: "#1D9BF0", business: "#1D9BF0", creator: "#FF9A2E" };
  const labels = {
    paid: "Paid subscriber — identity not independently verified",
    identity: "Identity verified by Converse review",
    business: "Business verified by Converse review",
    creator: "Converse app creator",
  };
  if (!Object.hasOwn(colors, kind)) return null;
  return (
    <span role="img" aria-label={labels[kind]} title={labels[kind]} style={{ display: "inline-flex", alignItems: "center", flexShrink: 0, verticalAlign: "middle" }}>
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" style={{ display: "block" }}>
        <path fill={colors[kind]} d="M8 0.7 9.8 1.6 11.8 1.4 13 3 14.9 4 14.7 6 15.5 8 14.7 9.9 14.9 11.9 13 12.9 11.8 14.6 9.8 14.4 8 15.3 6.2 14.4 4.2 14.6 3 12.9 1.1 11.9 1.3 9.9 0.5 8 1.3 6 1.1 4 3 3 4.2 1.4 6.2 1.6Z" />
        <path d="m4.5 8.1 2.1 2.1 4.8-4.7" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/* ---------------------------------------------------------
   REAL MICROPHONE RECORDING (shared by chat + comments)
   Uses MediaRecorder against the actual mic, not a fake timer.
--------------------------------------------------------- */
/* ---------------------------------------------------------
   Extract a still-frame thumbnail from a video data URL, for
   use in circular avatar previews (which can't render <video>).
--------------------------------------------------------- */
function extractVideoThumbnail(videoDataUrl) {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.src = videoDataUrl;
    video.muted = true;
    video.playsInline = true;
    video.addEventListener("loadeddata", () => {
      try {
        video.currentTime = Math.min(0.1, (video.duration || 1) / 4);
      } catch (e) {
        resolve(null);
      }
    });
    video.addEventListener("seeked", () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 200;
        canvas.height = video.videoHeight || 200;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      } catch (e) {
        resolve(null);
      }
    });
    video.addEventListener("error", () => resolve(null));
  });
}

function useVoiceRecorder() {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const secondsRef = useRef(0);

  const cleanup = () => {
    clearInterval(timerRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setRecording(false);
  };

  const startRecording = async () => {
    setError("");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Microphone recording isn't supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      secondsRef.current = 0;
      const mr = new MediaRecorder(stream);
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds((s) => { secondsRef.current = s + 1; return s + 1; }), 1000);
    } catch (e) {
      setError("Microphone access was denied — check your browser permissions.");
    }
  };

  const cancelRecording = () => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") mr.stop();
    cleanup();
    setSeconds(0);
  };

  const stopRecording = () =>
    new Promise((resolve) => {
      const mr = mediaRecorderRef.current;
      if (!mr || mr.state === "inactive") {
        cleanup();
        resolve(null);
        return;
      }
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const url = URL.createObjectURL(blob);
        const finalSeconds = secondsRef.current;
        cleanup();
        resolve({ audioUrl: url, duration: finalSeconds || 1 });
      };
      mr.stop();
    });

  useEffect(() => () => cleanup(), []);

  return { recording, seconds, error, startRecording, cancelRecording, stopRecording };
}

/* ---------------------------------------------------------
   SPLASH SCREEN
--------------------------------------------------------- */
function Splash({ onDone, theme }) {
  const [stage, setStage] = useState(0);
  // Keep the latest onDone in a ref so the boot timers run exactly once.
  // (Depending on onDone directly restarted them on every parent re-render.)
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const finished = useRef(false);
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    onDoneRef.current();
  };
  useEffect(() => {
    const timers = [
      setTimeout(() => setStage(1), 120),
      setTimeout(() => setStage(2), 900),
      setTimeout(() => setStage(3), 1700),
      setTimeout(() => finish(), 2900),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  const isLight = theme === "light";
  return (
    <div
      onClick={finish}
      style={{
        position: "absolute",
        inset: 0,
        backgroundColor: isLight ? "#FBFAF8" : "#000000",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        cursor: "pointer",
      }}
    >
      <img
        src={splashArtwork}
        alt="Converse — talk freely, connect deeply"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          filter: isLight ? "none" : "invert(1) hue-rotate(180deg)",
          opacity: stage >= 1 ? 1 : 0,
          transition: "opacity 0.9s cubic-bezier(.16,1,.3,1)",
        }}
      />

      <div
        style={{
          position: "absolute",
          bottom: 38,
          width: 30,
          height: 4,
          borderRadius: 2,
          background: isLight ? "rgba(20,20,24,0.14)" : "rgba(255,255,255,0.12)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            height: "100%",
            width: stage >= 1 ? "100%" : "0%",
            background: "linear-gradient(90deg, #FF6A3D, #FFC93D)",
            transition: "width 2.6s linear",
          }}
        />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------
   LOGIN SCREEN
--------------------------------------------------------- */
const LOGIN_STRINGS = {
  English: {
    welcomeBack: "Welcome back", subtitle: "Log in to keep up with your people",
    createTitle: "Create your account", createSubtitle: "Join Converse in a few seconds",
    identifierLabel: "Username, email, or phone", passwordLabel: "Password", confirmLabel: "Confirm password",
    nameLabel: "Full name", rememberMe: "Remember me", forgot: "Forgot password?",
    logIn: "Log in", or: "OR", google: "Continue with Google", apple: "Continue with Apple",
    biometric: "Sign in with biometrics", createAccount: "Create new account", haveAccount: "Already have an account?",
    backToLogin: "Log in", signUp: "Sign up",
    errIdentifierEmpty: "Enter your username, email, or phone number",
    errIdentifierInvalid: "That doesn't look like a valid email, phone, or username",
    errPasswordEmpty: "Enter your password", errPasswordShort: "Password must be at least 8 characters",
    errConfirmMismatch: "Passwords don't match", errNameEmpty: "Enter your name",
    errInvalidCreds: "Incorrect username/email/phone or password.",
    errNetwork: "Couldn't reach the server. Check your connection and try again.",
    errLocked: "Too many attempts. Try again in", retry: "Try again", seconds: "s",
    demoHint: "Your account is protected by a secure server session.",
    forgotUnavailable: "Password recovery is not configured on this server.",
    send: "Send reset link",
    emailPlaceholder: "Your email address",
  },
  Español: {
    welcomeBack: "Bienvenido de nuevo", subtitle: "Inicia sesión para conectar con tu gente",
    createTitle: "Crea tu cuenta", createSubtitle: "Únete a Converse en segundos",
    identifierLabel: "Usuario, correo o teléfono", passwordLabel: "Contraseña", confirmLabel: "Confirmar contraseña",
    nameLabel: "Nombre completo", rememberMe: "Recuérdame", forgot: "¿Olvidaste tu contraseña?",
    logIn: "Iniciar sesión", or: "O", google: "Continuar con Google", apple: "Continuar con Apple",
    biometric: "Iniciar con biometría", createAccount: "Crear cuenta nueva", haveAccount: "¿Ya tienes una cuenta?",
    backToLogin: "Iniciar sesión", signUp: "Registrarse",
    errIdentifierEmpty: "Ingresa tu usuario, correo o teléfono",
    errIdentifierInvalid: "Eso no parece un correo, teléfono o usuario válido",
    errPasswordEmpty: "Ingresa tu contraseña", errPasswordShort: "La contraseña debe tener al menos 8 caracteres",
    errConfirmMismatch: "Las contraseñas no coinciden", errNameEmpty: "Ingresa tu nombre",
    errInvalidCreds: "Usuario/correo/teléfono o contraseña incorrectos.",
    errNetwork: "No se pudo conectar al servidor. Revisa tu conexión e intenta de nuevo.",
    errLocked: "Demasiados intentos. Intenta de nuevo en", retry: "Reintentar", seconds: "s",
    demoHint: "Tu cuenta está protegida por una sesión segura del servidor.",
    forgotUnavailable: "La recuperación de contraseña no está configurada en este servidor.",
    send: "Enviar enlace",
    emailPlaceholder: "Tu correo electrónico",
  },
};
const DEFAULT_LOGIN_STRINGS = LOGIN_STRINGS.English;
function loginT(language, key) {
  return (LOGIN_STRINGS[language] && LOGIN_STRINGS[language][key]) || DEFAULT_LOGIN_STRINGS[key] || key;
}

function isValidEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}
function isValidPhone(v) {
  return /^\+?[0-9]{7,15}$/.test(v.trim().replace(/[\s()-]/g, ""));
}
function isValidUsername(v) {
  return /^[a-zA-Z0-9_.]{3,24}$/.test(v.trim());
}
function validateIdentifier(v) {
  const val = v.trim();
  if (!val) return { valid: false, empty: true };
  return { valid: isValidEmail(val) || isValidPhone(val) || isValidUsername(val), empty: false };
}

function RippleButton({ onClick, disabled, style, children, ...rest }) {
  const [ripples, setRipples] = useState([]);

  const handleClick = (e) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2;
    const id = Date.now() + Math.random();
    setRipples((prev) => [...prev, { id, x: e.clientX - rect.left - size / 2, y: e.clientY - rect.top - size / 2, size }]);
    setTimeout(() => setRipples((prev) => prev.filter((r) => r.id !== id)), 650);
    onClick?.(e);
  };

  return (
    <button
      {...rest}
      onClick={handleClick}
      disabled={disabled}
      style={{ position: "relative", overflow: "hidden", ...style }}
    >
      {children}
      {ripples.map((r) => (
        <span
          key={r.id}
          style={{
            position: "absolute",
            top: r.y,
            left: r.x,
            width: r.size,
            height: r.size,
            borderRadius: "50%",
            background: "rgba(255,255,255,0.35)",
            transform: "scale(0)",
            animation: "rippleExpand 0.65s ease-out",
            pointerEvents: "none",
          }}
        />
      ))}
    </button>
  );
}

function ForgotPasswordSheet({ onClose, t, strings }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");

  const submit = () => {
    if (!isValidEmail(email)) {
      setError(strings.errIdentifierInvalid);
      return;
    }
    setError(strings.forgotUnavailable);
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 20, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, border: `1px solid ${t.surfaceBorder}`, padding: "8px 20px calc(24px + env(safe-area-inset-bottom))" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "6px auto 16px" }} />
        <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text, marginBottom: 12 }}>{strings.forgot}</div>
        <input
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError(""); }}
          placeholder={strings.emailPlaceholder}
          aria-label={strings.emailPlaceholder}
          type="email"
          style={{ width: "100%", border: `1px solid ${error ? "#FF4D4D" : t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "11px 14px", fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, outline: "none", marginBottom: error ? 6 : 14 }}
        />
        {error && <div role="alert" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: "#FF4D4D", marginBottom: 12 }}>{error}</div>}
        <button onClick={submit} style={{ width: "100%", padding: "13px 0", borderRadius: 14, border: "none", cursor: "pointer", background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 14 }}>
          {strings.send}
        </button>
      </div>
    </div>
  );
}

function LoginScreen({ t, themeMode, setThemeMode, language, setLanguage, onAuthenticated }) {
  const strings = { ...DEFAULT_LOGIN_STRINGS, ...(LOGIN_STRINGS[language] || {}) };
  const [mode, setMode] = useState("login"); // 'login' | 'signup'
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState("");
  const [customGender, setCustomGender] = useState("");
  const [location, setLocation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [errors, setErrors] = useState({});
  const [authError, setAuthError] = useState(null); // { type, message }
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(null); // 'google' | 'apple' | null
  const [success, setSuccess] = useState(false);
  const [shake, setShake] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setMounted(true), 30);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const error = new URLSearchParams(window.location.search).get("auth_error");
    if (!error) return;
    const messages = {
      oauth_failed: "Sign-in could not be completed. Check the provider setup and try again.",
      oauth_expired: "That sign-in attempt expired. Please try again.",
      oauth_email: "The provider did not return a verified email address.",
    };
    setAuthError({ type: "oauth", message: messages[error] || messages.oauth_failed });
    window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash}`);
  }, []);

  // Detect whether this browser can use a platform authenticator such as
  // Face ID, Touch ID, Windows Hello, or a device PIN.
  useEffect(() => {
    let cancelled = false;
    if (window.PublicKeyCredential && window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) {
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
        .then((available) => { if (!cancelled) setBiometricAvailable(available); })
        .catch(() => {});
    }
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!lockedUntil) return;
    const iv = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(iv);
  }, [lockedUntil]);

  useEffect(() => {
    if (lockedUntil && now >= lockedUntil) {
      setLockedUntil(null);
      setFailedAttempts(0);
      setAuthError((e) => (e && e.type === "locked" ? null : e));
    }
  }, [now, lockedUntil]);

  const isLocked = !!lockedUntil && now < lockedUntil;
  const lockRemaining = isLocked ? Math.ceil((lockedUntil - now) / 1000) : 0;

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
  };

  const validate = () => {
    const errs = {};
    const idResult = validateIdentifier(identifier);
    if (idResult.empty) errs.identifier = strings.errIdentifierEmpty;
    else if (!idResult.valid) errs.identifier = strings.errIdentifierInvalid;

    if (!password) errs.password = strings.errPasswordEmpty;
    else if (mode === "signup" && password.length < 8) errs.password = strings.errPasswordShort;

    if (mode === "signup") {
      if (!name.trim()) errs.name = strings.errNameEmpty;
      if (confirmPassword !== password) errs.confirmPassword = strings.errConfirmMismatch;
    }
    return errs;
  };

  // --- Integration point -----------------------------------------------
  // In production this becomes a real network call, e.g.:
  //   const res = await fetch('/api/auth/login', {
  //     method: 'POST',
  //     headers: { 'Content-Type': 'application/json' },
  //     credentials: 'include', // send/receive an httpOnly secure session cookie
  //     body: JSON.stringify({ identifier, password }),
  //   });
  // Passwords should travel over HTTPS (TLS handles transport encryption)
  // and be hashed+salted (bcrypt/argon2) server-side on arrival — client-side
  // "encryption" of a password before sending it isn't meaningful security
  // on its own. The session token belongs in an httpOnly secure cookie or
  // platform keychain, never in localStorage/JS-readable storage.
  // Server-side rate limiting is what actually stops brute force; the
  // lockout below is a UX layer only, not a security boundary.
  // -----------------------------------------------------------------------
  const authenticate = async () => {
    const response = await fetch(`/api/auth/${mode === "signup" ? "signup" : "login"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        identifier,
        password,
        rememberMe,
        ...(mode === "signup" ? { name: name.trim(), dateOfBirth: dateOfBirth || null, gender: gender === "Other" ? customGender.trim() : gender, location: location.trim() } : {}),
      }),
    });
    const data = await authResponseJson(response);
    if (!response.ok) {
      const error = new Error(data.error || strings.errNetwork);
      error.status = response.status;
      throw error;
    }
    return data;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isLocked || loading) return;
    const errs = validate();
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      triggerShake();
      return;
    }
    setAuthError(null);
    setLoading(true);
    try {
      const result = await authenticate();
      setLoading(false);
      setFailedAttempts(0);
      setSuccess(true);
      setTimeout(() => onAuthenticated({ name: result.user.name, identifier, rememberMe, user: result.user }), 750);
    } catch (err) {
      setLoading(false);
      if (!err.status || err.status >= 500) {
        setAuthError({ type: "network", message: err.message || strings.errNetwork });
      } else if (err.status === 401) {
        const attempts = failedAttempts + 1;
        setFailedAttempts(attempts);
        if (attempts >= 5) {
          setLockedUntil(Date.now() + 30000);
          setAuthError({ type: "locked" });
        } else {
          setAuthError({ type: "invalid", message: strings.errInvalidCreds });
        }
      } else {
        setAuthError({ type: "invalid", message: err.message });
      }
      triggerShake();
    }
  };

  const handleOAuth = async (provider) => {
    if (loading || oauthLoading) return;
    setOauthLoading(provider);
    setAuthError(null);
    try {
      const response = await fetch("/api/auth/providers");
      const providers = await authResponseJson(response);
      if (!response.ok) throw new Error(providers.error || "Could not check sign-in providers.");
      if (!providers[provider]) {
        throw new Error(`${provider === "google" ? "Google" : "Apple"} sign-in is not configured on this server.`);
      }
      window.location.assign(`/api/auth/${provider}`);
    } catch (error) {
      setOauthLoading(null);
      setAuthError({ type: "oauth", message: error.message || "Sign-in provider is unavailable." });
    }
  };

  const handleBiometric = async () => {
    if (loading || oauthLoading) return;
    setOauthLoading("passkey");
    setAuthError(null);
    try {
      const optionsResponse = await fetch("/api/auth/passkeys/authentication/options", { method: "POST", credentials: "include" });
      const options = await authResponseJson(optionsResponse);
      if (!optionsResponse.ok) throw new Error(options.error || "Could not start passkey sign-in.");
      const response = await startAuthentication({ optionsJSON: options });
      const verifyResponse = await fetch("/api/auth/passkeys/authentication/verify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(response),
      });
      const result = await authResponseJson(verifyResponse);
      if (!verifyResponse.ok) {
        const message = result.error === "No matching passkey was found."
          ? "No passkey is registered for this account yet. Sign in with your password, then set one up in Profile."
          : result.error || "Passkey sign-in failed.";
        throw new Error(message);
      }
      setSuccess(true);
      setTimeout(() => onAuthenticated({ name: result.user.name, identifier: result.user.username, rememberMe: true, user: result.user }), 300);
    } catch (error) {
      setAuthError({ type: "biometric", message: error.message || "Passkey sign-in failed. Try again." });
    } finally {
      setOauthLoading(null);
    }
  };

  const fieldStyle = (hasError) => ({
    width: "100%",
    border: `1.5px solid ${hasError ? "#FF4D4D" : t.surfaceBorder}`,
    background: t.surface,
    borderRadius: 14,
    padding: "13px 44px 13px 14px",
    fontFamily: "'Inter', sans-serif",
    fontSize: 14,
    color: t.text,
    outline: "none",
  });

  const themeIcon = themeMode === "light" ? Sun : themeMode === "dark" ? Moon : Smartphone;
  const ThemeIcon = themeIcon;
  const cycleTheme = () => setThemeMode(themeMode === "light" ? "dark" : themeMode === "dark" ? "device" : "light");

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        background: t.bg,
        backgroundImage: t.bgGradient,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <style>{`
        @keyframes rippleExpand { from { transform: scale(0); opacity: 0.55; } to { transform: scale(1); opacity: 0; } }
        @keyframes shakeX { 0%, 100% { transform: translateX(0); } 20% { transform: translateX(-8px); } 40% { transform: translateX(7px); } 60% { transform: translateX(-5px); } 80% { transform: translateX(3px); } }
        @keyframes loginCardIn { from { opacity: 0; transform: translateY(22px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes spin360 { to { transform: rotate(360deg); } }
        @keyframes successPop { 0% { transform: scale(0.5); opacity: 0; } 60% { transform: scale(1.08); opacity: 1; } 100% { transform: scale(1); } }
      `}</style>

      {/* top controls: theme + language */}
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, padding: "18px 18px 0" }}>
        <div style={{ position: "relative" }}>
          <button
            onClick={() => setLangOpen((v) => !v)}
            aria-label="Change language"
            style={{ display: "flex", alignItems: "center", gap: 4, padding: "7px 10px", borderRadius: 20, border: `1px solid ${t.surfaceBorder}`, background: t.surface, backdropFilter: "blur(10px)", cursor: "pointer" }}
          >
            <Globe size={13} color={t.textDim} />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim, fontWeight: 600 }}>{language.slice(0, 2).toUpperCase()}</span>
          </button>
          {langOpen && (
            <div style={{ position: "absolute", top: 38, right: 0, background: t.surfaceStrong, backdropFilter: "blur(18px)", border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, overflow: "hidden", zIndex: 10, minWidth: 130, boxShadow: t.shadow }}>
              {["English", "Español", "Français", "Português", "العربية", "Kiswahili", "Igbo", "Yorùbá"].map((l) => (
                <button
                  key={l}
                  onClick={() => { setLanguage(l); setLangOpen(false); }}
                  style={{ width: "100%", textAlign: "left", padding: "9px 12px", background: l === language ? `${t.accent}18` : "none", border: "none", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.text }}
                >
                  {l}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          onClick={cycleTheme}
          aria-label={`Theme: ${themeMode}. Tap to change.`}
          style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 32, height: 32, borderRadius: "50%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, backdropFilter: "blur(10px)", cursor: "pointer" }}
        >
          <ThemeIcon size={14} color={t.text} />
        </button>
      </div>

      {/* scrollable content */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", display: "flex", flexDirection: "column", alignItems: "center", padding: "12px 22px 30px" }}>
        <div
          style={{
            width: "100%",
            maxWidth: 340,
            margin: "auto 0",
            opacity: mounted ? 1 : 0,
            animation: mounted ? "loginCardIn 0.55s cubic-bezier(.16,1,.3,1)" : "none",
          }}
        >
          {/* brand */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginBottom: 22 }}>
            <img
              src="/brand-mark.png"
              alt="App logo symbol"
              style={{ display: "block", width: 148, height: 92, objectFit: "contain", marginBottom: 16, filter: "drop-shadow(0 12px 26px rgba(20,24,60,0.38))" }}
            />
            <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 21, color: t.text, letterSpacing: 0.3 }}>
              {mode === "login" ? strings.welcomeBack : strings.createTitle}
            </div>
            <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim, marginTop: 5, textAlign: "center" }}>
              {mode === "login" ? strings.subtitle : strings.createSubtitle}
            </div>
          </div>

          {/* glass card */}
          <form
            onSubmit={handleSubmit}
            noValidate
            style={{
              background: t.surfaceStrong,
              backdropFilter: "blur(22px) saturate(160%)",
              WebkitBackdropFilter: "blur(22px) saturate(160%)",
              border: `1px solid ${t.surfaceBorder}`,
              borderRadius: 24,
              padding: 20,
              boxShadow: t.shadow,
              transform: shake ? undefined : "none",
              animation: shake ? "shakeX 0.5s ease" : "none",
            }}
          >
            {success ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "22px 6px", animation: "successPop 0.5s cubic-bezier(.16,1,.3,1)" }}>
                <div style={{ width: 56, height: 56, borderRadius: "50%", background: `${t.accent}22`, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 12 }}>
                  <CheckCircle2 size={28} color={t.accent} />
                </div>
                <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>
                  {mode === "login" ? strings.welcomeBack : strings.createTitle}
                </span>
              </div>
            ) : (
              <>
                {mode === "signup" && (
                  <div style={{ marginBottom: 12 }}>
                    <label htmlFor="login-name" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>
                      {strings.nameLabel}
                    </label>
                    <input
                      id="login-name"
                      value={name}
                      onChange={(e) => { setName(e.target.value); setErrors((p) => ({ ...p, name: undefined })); }}
                      aria-invalid={!!errors.name}
                      style={fieldStyle(errors.name)}
                    />
                    {errors.name && <div role="alert" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: "#FF4D4D", marginTop: 5 }}>{errors.name}</div>}
                  </div>
                )}

                {mode === "signup" && (
                  <>
                    <div style={{ marginBottom: 12 }}>
                      <label htmlFor="login-date-of-birth" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Date of birth (optional)</label>
                      <input id="login-date-of-birth" type="date" value={dateOfBirth} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDateOfBirth(e.target.value)} style={fieldStyle(false)} />
                    </div>
                    <div style={{ marginBottom: 12 }}>
                      <label htmlFor="login-gender" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Gender (optional)</label>
                      <select id="login-gender" value={gender} onChange={(e) => setGender(e.target.value)} style={fieldStyle(false)}>
                        <option value="">Prefer not to say</option>
                        <option value="Woman">Woman</option>
                        <option value="Man">Man</option>
                        <option value="Non-binary">Non-binary</option>
                        <option value="Other">Self-describe</option>
                      </select>
                      {gender === "Other" && <input aria-label="Describe your gender" value={customGender} onChange={(e) => setCustomGender(e.target.value)} maxLength={60} placeholder="Describe your gender (optional)" style={{ ...fieldStyle(false), marginTop: 8 }} />}
                    </div>
                    <div style={{ marginBottom: 12 }}>
                      <label htmlFor="login-location" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Location (optional)</label>
                      <input id="login-location" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} autoComplete="address-level2" placeholder="City or region" style={fieldStyle(false)} />
                    </div>
                  </>
                )}

                <div style={{ marginBottom: 12 }}>
                  <label htmlFor="login-identifier" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>
                    {strings.identifierLabel}
                  </label>
                  <input
                    id="login-identifier"
                    value={identifier}
                    onChange={(e) => { setIdentifier(e.target.value); setErrors((p) => ({ ...p, identifier: undefined })); setAuthError(null); }}
                    aria-invalid={!!errors.identifier}
                    autoComplete="username"
                    style={fieldStyle(errors.identifier)}
                  />
                  {errors.identifier && <div role="alert" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: "#FF4D4D", marginTop: 5 }}>{errors.identifier}</div>}
                </div>

                <div style={{ marginBottom: mode === "signup" ? 12 : 8 }}>
                  <label htmlFor="login-password" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>
                    {strings.passwordLabel}
                  </label>
                  <div style={{ position: "relative" }}>
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => { setPassword(e.target.value); setErrors((p) => ({ ...p, password: undefined })); setAuthError(null); }}
                      aria-invalid={!!errors.password}
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      style={fieldStyle(errors.password)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", display: "flex", padding: 2 }}
                    >
                      {showPassword ? <EyeOff size={16} color={t.textDim} /> : <Eye size={16} color={t.textDim} />}
                    </button>
                  </div>
                  {errors.password && <div role="alert" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: "#FF4D4D", marginTop: 5 }}>{errors.password}</div>}
                </div>

                {mode === "signup" && (
                  <div style={{ marginBottom: 8 }}>
                    <label htmlFor="login-confirm" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>
                      {strings.confirmLabel}
                    </label>
                    <input
                      id="login-confirm"
                      type={showPassword ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(e) => { setConfirmPassword(e.target.value); setErrors((p) => ({ ...p, confirmPassword: undefined })); }}
                      aria-invalid={!!errors.confirmPassword}
                      style={fieldStyle(errors.confirmPassword)}
                    />
                    {errors.confirmPassword && <div role="alert" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: "#FF4D4D", marginTop: 5 }}>{errors.confirmPassword}</div>}
                  </div>
                )}

                {mode === "login" && (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        style={{ width: 15, height: 15, accentColor: t.accent, cursor: "pointer" }}
                      />
                      <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim }}>{strings.rememberMe}</span>
                    </label>
                    <button type="button" onClick={() => setForgotOpen(true)} style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600, color: t.accent }}>
                      {strings.forgot}
                    </button>
                  </div>
                )}

                {authError && authError.type !== "biometric" && (
                  <div role="alert" style={{ display: "flex", alignItems: "flex-start", gap: 8, background: "rgba(255,77,77,0.1)", border: "1px solid rgba(255,77,77,0.3)", borderRadius: 12, padding: "10px 12px", marginBottom: 14 }}>
                    <AlertTriangle size={15} color="#FF4D4D" style={{ flexShrink: 0, marginTop: 1 }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: "#FF4D4D", lineHeight: 1.4 }}>
                        {authError.type === "locked" ? `${strings.errLocked} ${lockRemaining}${strings.seconds}` : authError.message}
                      </div>
                      {authError.type === "network" && (
                        <button type="submit" style={{ marginTop: 6, background: "none", border: "none", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 700, color: "#FF4D4D", textDecoration: "underline" }}>
                          {strings.retry}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <RippleButton
                  type="submit"
                  disabled={loading || isLocked}
                  style={{
                    width: "100%",
                    padding: "14px 0",
                    borderRadius: 16,
                    border: "none",
                    cursor: loading || isLocked ? "default" : "pointer",
                    opacity: isLocked ? 0.55 : 1,
                    background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
                    color: "#fff",
                    fontFamily: "'Inter', sans-serif",
                    fontWeight: 700,
                    fontSize: 14.5,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    marginBottom: 16,
                  }}
                >
                  {loading ? (
                    <Loader2 size={17} color="#fff" style={{ animation: "spin360 0.8s linear infinite" }} />
                  ) : (
                    <span>{mode === "login" ? strings.logIn : strings.signUp}</span>
                  )}
                </RippleButton>

                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
                  <div style={{ flex: 1, height: 1, background: t.divider }} />
                  <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: t.textDim, fontWeight: 600 }}>{strings.or}</span>
                  <div style={{ flex: 1, height: 1, background: t.divider }} />
                </div>

                <RippleButton
                  type="button"
                  onClick={() => handleOAuth("google")}
                  disabled={!!oauthLoading || loading}
                  style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 10, padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface, cursor: "pointer", marginBottom: 10 }}
                >
                  {oauthLoading === "google" ? (
                    <Loader2 size={15} color={t.text} style={{ animation: "spin360 0.8s linear infinite" }} />
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28V6.63H1.29A11.98 11.98 0 0 0 0 12c0 1.94.46 3.78 1.29 5.37l3.98-3.09z"/><path fill="#EA4335" d="M12 4.77c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.94 1.19 15.23 0 12 0 7.31 0 3.26 2.7 1.29 6.63l3.98 3.09C6.22 6.88 8.87 4.77 12 4.77z"/></svg>
                  )}
                  <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{strings.google}</span>
                </RippleButton>

                <RippleButton
                  type="button"
                  onClick={() => handleOAuth("apple")}
                  disabled={!!oauthLoading || loading}
                  style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 10, padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface, cursor: "pointer", marginBottom: biometricAvailable ? 10 : 4 }}
                >
                  {oauthLoading === "apple" ? (
                    <Loader2 size={15} color={t.text} style={{ animation: "spin360 0.8s linear infinite" }} />
                  ) : (
                    <svg width="15" height="15" viewBox="0 0 384 512" fill={t.text}><path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/></svg>
                  )}
                  <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{strings.apple}</span>
                </RippleButton>

                {biometricAvailable && mode === "login" && (
                  <>
                    <RippleButton
                      type="button"
                      onClick={handleBiometric}
                      disabled={!!oauthLoading || loading}
                      style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "11px 0", borderRadius: 14, border: `1px dashed ${t.surfaceBorder}`, background: "none", cursor: "pointer" }}
                    >
                      {oauthLoading === "passkey" ? <Loader2 size={16} color={t.accent} style={{ animation: "spin360 0.8s linear infinite" }} /> : <Fingerprint size={16} color={t.accent} />}
                      <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, fontWeight: 600, color: t.accent }}>{strings.biometric}</span>
                    </RippleButton>
                    <div style={{ marginTop: 7, fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: t.textDim, lineHeight: 1.45, textAlign: "center" }}>
                      First sign in with your password and set up a passkey in Profile.
                    </div>
                  </>
                )}

                {authError?.type === "biometric" && (
                  <div style={{ marginTop: 10, fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim, lineHeight: 1.5, textAlign: "center" }}>
                    {authError.message}
                  </div>
                )}
              </>
            )}
          </form>

          {!success && (
            <div style={{ textAlign: "center", marginTop: 20 }}>
              <button
                type="button"
                onClick={() => { setMode(mode === "login" ? "signup" : "login"); setErrors({}); setAuthError(null); }}
                style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontSize: 12.5, fontWeight: 700, color: t.accent }}
              >
                {mode === "login" ? strings.createAccount : `${strings.haveAccount} ${strings.backToLogin}`}
              </button>
            </div>
          )}

          {!success && (
            <div style={{ textAlign: "center", marginTop: 18, fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: t.textDim, opacity: 0.7, lineHeight: 1.5 }}>
              {strings.demoHint}
            </div>
          )}
        </div>
      </div>

      {forgotOpen && <ForgotPasswordSheet onClose={() => setForgotOpen(false)} t={t} strings={strings} />}
    </div>
  );
}

/* ---------------------------------------------------------
   STORIES ROW
--------------------------------------------------------- */
function StoriesRow({ t, onGoLive, onOpenLive, onOpenStory, myStories, onAddStory, onViewMyStory, dataSaver = false }) {
  const fileInputRef = useRef(null);
  const hasStories = myStories.length > 0;
  const [liveBroadcasts, setLiveBroadcasts] = useState([]);
  const [liveError, setLiveError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const loadLive = () => apiRequest("/api/creator/live")
      .then((result) => {
        if (cancelled) return;
        setLiveBroadcasts(result.broadcasts || []);
        setLiveError("");
      })
      .catch((error) => {
        if (!cancelled) setLiveError(error.message);
      });
    loadLive();
    const timer = setInterval(loadLive, 30_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  const openFilePicker = () => fileInputRef.current?.click();

  const readAsDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const handleFile = async (e) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length === 0) return;
    for (const file of files) {
      const isVideo = file.type.startsWith("video/");
      const dataUrl = file.type.startsWith("image/") ? await prepareImageUpload(file, dataSaver) : await readAsDataUrl(file);
      if (isVideo) {
        const thumbnail = await extractVideoThumbnail(dataUrl);
        onAddStory({ type: "video", video: dataUrl, thumbnail });
      } else {
        onAddStory({ type: "image", image: dataUrl, thumbnail: dataUrl });
      }
    }
  };

  const otherStories = STORIES.filter((s) => !s.you && !s.live);
  const viewableStories = otherStories;

  return (
    <div
      style={{
        display: "flex",
        gap: 16,
        padding: "14px 16px 16px",
        overflowX: "auto",
        borderBottom: `1px solid ${t.divider}`,
      }}
    >
      <input ref={fileInputRef} type="file" accept="image/*,video/*" multiple onChange={handleFile} style={{ display: "none" }} />

      {/* Go Live tile */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, flexShrink: 0, width: 58 }}>
        <button onClick={onGoLive} style={{ position: "relative", width: 56, height: 56, background: "none", border: "none", cursor: "pointer", padding: 0 }}>
          <div style={{ width: "100%", height: "100%", borderRadius: "50%", background: t.surface, border: `1.6px dashed #FF3D3D`, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Radio size={20} color="#FF3D3D" />
          </div>
        </button>
        <span style={{ fontSize: 11, color: "#FF3D3D", fontFamily: "'Inter', sans-serif", fontWeight: 600 }}>Go Live</span>
      </div>

      {/* Your story tile — fixed: the "+" was previously nested inside the same
          button as the avatar (invalid, non-functional markup), so once you had
          one story there was no way to trigger the picker again. Now the avatar
          (view) and the "+" (add another) are separate, sibling controls. */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, flexShrink: 0, width: 58 }}>
        <div style={{ position: "relative", width: 56, height: 56 }}>
          <button
            onClick={hasStories ? onViewMyStory : openFilePicker}
            style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex" }}
          >
            <Avatar
              initials="+"
              grad={[t.surface, t.surface]}
              image={hasStories ? myStories[myStories.length - 1].thumbnail : null}
              size={56}
              ring={hasStories ? [t.accent, "#FFC93D"] : null}
              t={t}
            />
            {!hasStories && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: "50%",
                  border: `1.6px dashed ${t.textDim}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Plus size={18} color={t.textDim} />
              </div>
            )}
          </button>
          {hasStories && (
            <button
              onClick={openFilePicker}
              aria-label="Add another story"
              style={{ position: "absolute", bottom: -2, right: -2, width: 18, height: 18, borderRadius: "50%", background: t.accent, border: `2px solid ${t.bg}`, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0 }}
            >
              <Plus size={11} color="#fff" />
            </button>
          )}
        </div>
        <span style={{ fontSize: 11, color: t.textDim, fontFamily: "'Inter', sans-serif" }}>
          {hasStories ? `Your story${myStories.length > 1 ? ` (${myStories.length})` : ""}` : "Your story"}
        </span>
      </div>

      {otherStories.map((s) => (
        <div key={s.id} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, flexShrink: 0, width: 58 }}>
          <button
            onClick={() => onOpenStory(viewableStories.indexOf(s))}
            style={{ position: "relative", background: "none", border: "none", cursor: "pointer", padding: 0 }}
          >
            <Avatar
              initials={s.initials}
              grad={s.grad}
              size={56}
              ring={s.viewed ? ["#5b5960", "#5b5960"] : [t.accent, "#FFC93D"]}
              t={t}
            />
          </button>
          <span style={{ fontSize: 11, color: t.textDim, fontFamily: "'Inter', sans-serif", maxWidth: 58, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {s.name}
          </span>
        </div>
      ))}
      {liveBroadcasts.map((broadcast) => (
        <div key={broadcast.id} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, flexShrink: 0, width: 58 }}>
          <button onClick={() => onOpenLive(broadcast)} aria-label={`Watch ${broadcast.creator.username} LIVE`} style={{ position: "relative", border: 0, padding: 0, background: "none", cursor: "pointer" }}>
            <Avatar initials={broadcast.creator.username.slice(0, 2).toUpperCase()} image={broadcast.creator.avatarUrl} grad={["#FF3D3D", "#FF6A3D"]} size={56} ring={["#FF3D3D", "#FF3D3D"]} t={t} />
            <span style={{ position: "absolute", bottom: -3, left: "50%", transform: "translateX(-50%)", background: "#FF3D3D", color: "#fff", font: "700 8px Inter, sans-serif", padding: "2px 6px", borderRadius: 5, border: `1.5px solid ${t.bg}` }}>LIVE</span>
          </button>
          <span style={{ fontSize: 10, color: t.textDim, maxWidth: 58, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "'Inter', sans-serif" }}>@{broadcast.creator.username}</span>
        </div>
      ))}
      {liveError && <span role="status" style={{ alignSelf: "center", color: t.textDim, font: "10px Inter, sans-serif" }}>LIVE discovery unavailable: {liveError}</span>}
    </div>
  );
}

/* ---------------------------------------------------------
   STORY VIEWER — real full-screen viewer with progress bars,
   auto-advance, and tap-to-navigate (replaces the old stub
   that just showed a "opens in a later build" toast)
--------------------------------------------------------- */
const STORY_DURATION_MS = 5000;

function StoryViewerScreen({ stories, startIndex, onClose, chats, onDeleteStory, onForwardStory, t }) {
  const [localStories, setLocalStories] = useState(stories);
  const [index, setIndex] = useState(startIndex);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [comments, setComments] = useState({}); // { [storyId]: [{id, name, text}] }
  const [commentText, setCommentText] = useState("");
  const [hearts, setHearts] = useState([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [toast, setToast] = useState("");
  const [videoEnded, setVideoEnded] = useState(false);
  const rafRef = useRef(null);
  const startRef = useRef(null);
  const pausedAtRef = useRef(0);
  const videoRef = useRef(null);

  const story = localStories[index];
  const isVideo = !!(story && (story.type === "video" || story.video));
  const storyComments = (story && comments[story.id]) || [];

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1700);
  };

  const goNext = () => {
    setVideoEnded(false);
    if (index >= localStories.length - 1) {
      onClose();
    } else {
      setIndex((i) => i + 1);
    }
  };

  const goPrev = () => {
    setVideoEnded(false);
    if (index <= 0) {
      setProgress(0);
      startRef.current = performance.now();
    } else {
      setIndex((i) => i - 1);
    }
  };

  // image/gradient stories: fixed-duration timer drives progress
  useEffect(() => {
    if (isVideo) return;
    setProgress(0);
    startRef.current = performance.now();
    pausedAtRef.current = 0;

    const tick = (now) => {
      if (paused || menuOpen || forwardOpen) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      const elapsed = now - startRef.current;
      const pct = Math.min(1, elapsed / STORY_DURATION_MS);
      setProgress(pct);
      if (pct >= 1) {
        goNext();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, isVideo, localStories.length]);

  useEffect(() => {
    if (isVideo) return;
    if (paused) {
      pausedAtRef.current = performance.now();
    } else if (pausedAtRef.current) {
      const pausedFor = performance.now() - pausedAtRef.current;
      startRef.current += pausedFor;
    }
  }, [paused, isVideo]);

  // video stories: progress driven by real playback, pause/resume the actual video
  useEffect(() => {
    if (!isVideo) return;
    setProgress(0);
    setVideoEnded(false);
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = 0;
    el.play().catch(() => {});
  }, [index, isVideo]);

  useEffect(() => {
    if (!isVideo) return;
    const el = videoRef.current;
    if (!el) return;
    if (paused || menuOpen || forwardOpen) el.pause();
    else el.play().catch(() => {});
  }, [paused, isVideo, menuOpen, forwardOpen]);

  if (!story) return null;

  const grad = story.grad || [t.accent, "#FF3D6A", "#FFC93D"];

  const sendReaction = () => {
    const id = Date.now() + Math.random();
    setHearts((prev) => [...prev, { id, x: 20 + Math.random() * 55 }]);
    setTimeout(() => setHearts((prev) => prev.filter((h) => h.id !== id)), 1800);
  };

  const sendComment = () => {
    if (!commentText.trim()) return;
    setComments((prev) => ({
      ...prev,
      [story.id]: [...(prev[story.id] || []), { id: Date.now(), name: "you.on.converse", text: commentText.trim() }],
    }));
    setCommentText("");
  };

  const saveStory = async () => {
    const dataUrl = isVideo ? story.video : story.image;
    if (!dataUrl) {
      showToast("Nothing to save for this story");
      return;
    }
    try {
      await downloadWithCreatorWatermark(dataUrl, originalCreatorUsername(story), isVideo, `story-${story.id}`);
      setMenuOpen(false);
      showToast("Saved with the creator watermark");
    } catch (error) {
      showToast(error.message);
    }
  };

  const deleteStory = () => {
    const remaining = localStories.filter((s) => s.id !== story.id);
    onDeleteStory(story.id);
    setMenuOpen(false);
    if (remaining.length === 0) {
      onClose();
    } else {
      setLocalStories(remaining);
      setIndex((i) => Math.min(i, remaining.length - 1));
    }
  };

  const handleForwardPick = (targetChatId) => {
    onForwardStory(story, targetChatId);
    setForwardOpen(false);
    setMenuOpen(false);
    showToast("Story forwarded");
  };

  return (
    <div
      style={{ position: "absolute", inset: 0, zIndex: 70, background: "#000", overflow: "hidden" }}
      onMouseDown={() => setPaused(true)}
      onMouseUp={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      onTouchEnd={() => setPaused(false)}
    >
      {isVideo ? (
        <video
          ref={videoRef}
          src={story.video}
          playsInline
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (el.duration) setProgress(el.currentTime / el.duration);
          }}
          onEnded={() => {
            setProgress(1);
            setVideoEnded(true);
            playVideoEndSound();
          }}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : story.image ? (
        <img src={story.image} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
      ) : (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `linear-gradient(155deg, ${grad[0]}, ${grad[1]} 55%, ${grad[2] || grad[1]})`,
          }}
        />
      )}
      <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(0,0,0,0.5) 0%, transparent 18%, transparent 65%, rgba(0,0,0,0.65) 100%)", pointerEvents: "none" }} />
      {videoEnded && (
        <div className="video-end-card" style={{ position: "absolute", inset: 0, zIndex: 5, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, background: "#000", color: "#fff", fontFamily: "'Inter', sans-serif" }}>
          <img src="/brand-mark.png" alt="App logo symbol" style={{ width: "min(240px, 62vw)", maxHeight: "25vh", objectFit: "contain" }} />
          <span style={{ fontSize: 15, fontWeight: 650 }}>@{originalCreatorUsername(story)}</span>
          <button type="button" onClick={(event) => {
            event.stopPropagation();
            const video = videoRef.current;
            if (!video) return;
            video.currentTime = 0;
            setProgress(0);
            setVideoEnded(false);
            video.play().catch((error) => showToast(error.message || "This story could not be replayed."));
          }} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 15px", border: "1px solid rgba(255,255,255,0.32)", borderRadius: 22, background: "rgba(255,255,255,0.1)", color: "#fff", fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
            <RotateCcw size={15} /> Replay
          </button>
        </div>
      )}

      {/* progress bars */}
      <div style={{ position: "absolute", top: 12, left: 10, right: 10, display: "flex", gap: 4, zIndex: 2 }}>
        {localStories.map((s, i) => (
          <div key={s.id} style={{ flex: 1, height: 3, borderRadius: 2, background: "rgba(255,255,255,0.3)", overflow: "hidden" }}>
            <div
              style={{
                height: "100%",
                background: "#fff",
                width: i < index ? "100%" : i === index ? `${progress * 100}%` : "0%",
                transition: i === index ? "none" : "width 0.15s ease",
              }}
            />
          </div>
        ))}
      </div>

      {/* header */}
      <div style={{ position: "absolute", top: 24, left: 12, right: 12, display: "flex", alignItems: "center", gap: 8, zIndex: 2 }}>
        <Avatar initials={story.initials} grad={story.grad || [t.accent, "#FF3D6A"]} image={story.avatarImage} size={32} t={t} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 5, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13, color: "#fff" }}>
            {story.name} <VerifiedDot kind={story.verified} />
          </span>
        </div>
        <button onClick={() => setMenuOpen(true)} style={{ width: 32, height: 32, borderRadius: "50%", background: "rgba(255,255,255,0.15)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
          <MoreVertical size={16} color="#fff" />
        </button>
        <button onClick={onClose} style={{ width: 32, height: 32, borderRadius: "50%", background: "rgba(255,255,255,0.15)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
          <X size={16} color="#fff" />
        </button>
      </div>

      {/* tap zones — inset from top (header) and bottom (comment bar) so they don't swallow those controls' clicks */}
      <div style={{ position: "absolute", top: 64, bottom: 74, left: 0, right: 0, display: "flex", zIndex: 1 }}>
        <button onClick={goPrev} style={{ flex: 1, background: "none", border: "none", cursor: "pointer" }} aria-label="Previous story" />
        <button onClick={goNext} style={{ flex: 1, background: "none", border: "none", cursor: "pointer" }} aria-label="Next story" />
      </div>

      {/* floating reaction hearts */}
      <div style={{ position: "absolute", right: 14, bottom: 84, width: 44, height: 220, pointerEvents: "none", zIndex: 2 }}>
        {hearts.map((h) => (
          <Heart key={h.id} size={22} color="#FF3D5A" fill="#FF3D5A" style={{ position: "absolute", left: h.x, bottom: 0, animation: "floatUp 1.8s ease-out forwards" }} />
        ))}
      </div>

      {/* comments list */}
      {storyComments.length > 0 && (
        <div style={{ position: "absolute", left: 12, right: 12, bottom: 66, maxHeight: 130, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6, zIndex: 2 }}>
          {storyComments.slice(-6).map((c) => (
            <div key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "rgba(0,0,0,0.45)", padding: "5px 10px", borderRadius: 14, alignSelf: "flex-start", maxWidth: "85%" }}>
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: "#FFC93D" }}>{c.name}</span>
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: "#fff" }}>{c.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* comment + react bar */}
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, display: "flex", alignItems: "center", gap: 8, padding: "10px 14px calc(12px + env(safe-area-inset-bottom))", zIndex: 2 }}>
        <input
          value={commentText}
          onChange={(e) => setCommentText(e.target.value)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
          onKeyDown={(e) => e.key === "Enter" && sendComment()}
          placeholder="Send a comment…"
          style={{ flex: 1, border: "1px solid rgba(255,255,255,0.25)", background: "rgba(255,255,255,0.12)", borderRadius: 20, padding: "9px 14px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: "#fff", outline: "none", minWidth: 0 }}
        />
        {commentText.trim() ? (
          <button onClick={sendComment} style={{ width: 36, height: 36, borderRadius: "50%", background: t.accent, border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
            <Send size={15} color="#fff" />
          </button>
        ) : (
          <button onClick={sendReaction} style={{ width: 36, height: 36, borderRadius: "50%", background: "rgba(255,255,255,0.15)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
            <Heart size={17} color="#FF3D5A" fill="#FF3D5A" />
          </button>
        )}
      </div>

      {menuOpen && (
        <div style={{ position: "absolute", inset: 0, zIndex: 10, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={() => setMenuOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", background: "#161618", borderTopLeftRadius: 22, borderTopRightRadius: 22, border: "1px solid rgba(255,255,255,0.1)", padding: "8px 18px calc(20px + env(safe-area-inset-bottom))" }}>
            <div style={{ width: 34, height: 4, borderRadius: 2, background: "rgba(255,255,255,0.2)", margin: "6px auto 10px" }} />
            <button onClick={saveStory} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
              <Download size={16} color="#fff" />
              <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: "#fff" }}>Save story</span>
            </button>
            <button onClick={() => setForwardOpen(true)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left", borderBottom: story.mine ? "1px solid rgba(255,255,255,0.08)" : "none" }}>
              <CornerUpRight size={16} color="#fff" />
              <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: "#fff" }}>Forward story</span>
            </button>
            {story.mine && (
              <button onClick={deleteStory} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                <Trash2 size={16} color="#FF4D4D" />
                <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: "#FF4D4D" }}>Delete story</span>
              </button>
            )}
            <button onClick={() => setMenuOpen(false)} style={{ width: "100%", marginTop: 10, padding: "12px 0", borderRadius: 14, border: "1px solid rgba(255,255,255,0.15)", cursor: "pointer", background: "rgba(255,255,255,0.08)", color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5 }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {forwardOpen && (
        <ForwardSheet chats={chats} currentChatId={null} onClose={() => setForwardOpen(false)} onPick={handleForwardPick} t={t} />
      )}

      {toast && (
        <div
          style={{
            position: "absolute",
            bottom: 90,
            left: "50%",
            transform: "translateX(-50%)",
            background: "rgba(20,20,24,0.9)",
            border: "1px solid rgba(255,255,255,0.12)",
            backdropFilter: "blur(14px)",
            padding: "9px 16px",
            borderRadius: 20,
            fontFamily: "'Inter', sans-serif",
            fontSize: 12,
            color: "#fff",
            whiteSpace: "nowrap",
            zIndex: 15,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------
   VERTICAL VIDEO FEED — TikTok/Reels-style full-screen player.
   Swipe up/down (native scroll-snap) moves between videos;
   double-tap likes with a heart-burst animation.
--------------------------------------------------------- */
function VideoFeedSlide({ post, index, videoRefs, liked, onToggleLike, onDoubleTap, onLoadComments, onAddComment, onDeleteComment, onShare, onPlaybackStart, onPlaybackEnd, onOpenProfile, myUsername, myAvatarGrad, myAvatarImage, dataSaver, t }) {
  const lastTapRef = useRef(0);
  const tapTimeoutRef = useRef(null);
  const seekingRef = useRef(false);
  const [showBigHeart, setShowBigHeart] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState([]);
  const [playing, setPlaying] = useState(false);
  const [showPlayIcon, setShowPlayIcon] = useState(false);
  const [ended, setEnded] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [commentCount, setCommentCount] = useState(post.comments || 0);
  const [likeCount, setLikeCount] = useState(post.likes || 0);
  const [actionError, setActionError] = useState("");
  const displayedCommentCount = commentCount;

  const addComment = async (payload) => {
    try {
      const comment = await onAddComment(post.postId, payload);
      setComments((prev) => [...prev, comment]);
      setCommentCount((count) => count + 1);
    } catch (error) {
      setActionError(error.message);
    }
  };

  const deleteComment = async (commentId) => {
    try {
      await onDeleteComment(post.postId, commentId);
      setComments((prev) => prev.filter((comment) => comment.id !== commentId));
      setCommentCount((count) => Math.max(0, count - 1));
    } catch (error) {
      setActionError(error.message);
    }
  };

  const openComments = async () => {
    setCommentsOpen(true);
    try {
      setComments(await onLoadComments(post.postId));
    } catch (error) {
      setActionError(error.message);
    }
  };

  const togglePlayPause = () => {
    const el = videoRefs.current[index];
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setPlaying(true);
    } else {
      el.pause();
      setPlaying(false);
    }
    setShowPlayIcon(true);
    setTimeout(() => setShowPlayIcon(false), 500);
  };

  // Single tap pauses/plays; a second tap within 300ms upgrades it to a
  // double-tap like instead. The single-tap action is delayed slightly so
  // it can be cancelled if a second tap arrives in time.
  const handleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      clearTimeout(tapTimeoutRef.current);
      onDoubleTap().then((result) => setLikeCount(result.count)).catch((error) => setActionError(error.message));
      setShowBigHeart(true);
      setTimeout(() => setShowBigHeart(false), 800);
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
      tapTimeoutRef.current = setTimeout(() => togglePlayPause(), 280);
    }
  };

  const seekTo = (clientX, barEl) => {
    const rect = barEl.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const el = videoRefs.current[index];
    if (el && duration) {
      el.currentTime = pct * duration;
      setCurrentTime(el.currentTime);
    }
  };

  const progressPct = duration ? (currentTime / duration) * 100 : 0;

  return (
    <div
      data-index={index}
      onClick={handleTap}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        scrollSnapAlign: "start",
        scrollSnapStop: "always",
        overflow: "hidden",
        flexShrink: 0,
      }}
    >
      <video
        ref={(el) => { videoRefs.current[index] = el; }}
        src={post.video}
        preload={dataSaver ? "none" : "metadata"}
        playsInline
        onPlay={() => { setPlaying(true); setEnded(false); onPlaybackStart(); }}
        onPause={() => { setPlaying(false); onPlaybackEnd(); }}
        onEnded={() => { setPlaying(false); setEnded(true); playVideoEndSound(); }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => { if (!seekingRef.current) setCurrentTime(e.currentTarget.currentTime); }}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "fill", background: "#000", filter: post.filter || "none" }}
      />
      <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(0,0,0,0.3) 0%, transparent 20%, transparent 55%, rgba(0,0,0,0.6) 100%)", pointerEvents: "none" }} />

      {ended && (
        <div className="video-end-card" style={{ position: "absolute", inset: 0, zIndex: 4, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, background: "#000", color: "#fff", fontFamily: "'Inter', sans-serif" }}>
          <img src="/brand-mark.png" alt="Converse app mark" style={{ width: "min(300px, 68vw)", maxHeight: "30vh", objectFit: "contain" }} />
          <span style={{ fontSize: 15, fontWeight: 650 }}>@{post.user}</span>
          <button
            onClick={(event) => {
              event.stopPropagation();
              const video = videoRefs.current[index];
              if (!video) return;
              video.currentTime = 0;
              setEnded(false);
              video.play().catch((error) => setActionError(error.message || "This video could not be replayed."));
            }}
            style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, padding: "9px 15px", border: "1px solid rgba(255,255,255,0.32)", borderRadius: 22, background: "rgba(255,255,255,0.1)", color: "#fff", fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
          >
            <RotateCcw size={15} /> Replay
          </button>
        </div>
      )}

      {showBigHeart && (
        <Heart
          size={92}
          color="#fff"
          fill="#fff"
          style={{ position: "absolute", top: "50%", left: "50%", marginTop: -46, marginLeft: -46, animation: "heartPop 0.8s ease-out forwards", pointerEvents: "none" }}
        />
      )}

      {showPlayIcon && (
        <div style={{ position: "absolute", top: "50%", left: "50%", marginTop: -30, marginLeft: -30, width: 60, height: 60, borderRadius: "50%", background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", animation: "heartPop 0.5s ease-out forwards", pointerEvents: "none" }}>
          {playing ? <Play size={26} color="#fff" fill="#fff" style={{ marginLeft: 3 }} /> : <Pause size={24} color="#fff" fill="#fff" />}
        </div>
      )}

      {/* bottom-left caption/user info */}
      <div style={{ position: "absolute", left: 14, right: 78, bottom: 42, zIndex: 2 }}>
        <button
          onClick={(e) => { e.stopPropagation(); onOpenProfile({ username: post.user, initials: post.initials, grad: post.avatarGrad, verified: post.verified }); }}
          style={{ display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", cursor: "pointer", marginBottom: 8, padding: 0 }}
        >
          <Avatar initials={post.initials} grad={post.avatarGrad} image={post.avatarImage} size={30} t={t} />
          <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13.5, color: "#fff" }}>{post.user}</span>
          {post.sponsored && <span style={{ font: "600 10px Inter, sans-serif", color: "rgba(255,255,255,0.8)" }}>Sponsored</span>}
        </button>
        {post.caption && <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: "#fff", lineHeight: 1.4 }}>{post.caption}</div>}
      </div>

      {/* right-side action rail */}
      <div style={{ position: "absolute", right: 12, bottom: 42, display: "flex", flexDirection: "column", alignItems: "center", gap: 18, zIndex: 2 }}>
        <button onClick={async (e) => {
          e.stopPropagation();
          try {
            const result = await onToggleLike();
            setLikeCount(result.count);
          } catch (error) {
            setActionError(error.message);
          }
        }} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
          <Heart size={26} color={liked ? "#FF3D5A" : "#fff"} fill={liked ? "#FF3D5A" : "none"} />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: "#fff", fontWeight: 600 }}>{likeCount}</span>
        </button>
        <button onClick={(e) => { e.stopPropagation(); openComments(); }} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
          <MessageSquare size={24} color="#fff" />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: "#fff", fontWeight: 600 }}>{displayedCommentCount}</span>
        </button>
        <button onClick={async (e) => {
          e.stopPropagation();
          try {
            await onShare(post.postId, post.caption);
          } catch (error) {
            setActionError(error.message);
          }
        }} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
          <Share2 size={22} color="#fff" />
        </button>
      </div>

      {/* seekable progress slider */}
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => { e.stopPropagation(); seekingRef.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); seekTo(e.clientX, e.currentTarget); }}
        onPointerMove={(e) => { if (seekingRef.current) seekTo(e.clientX, e.currentTarget); }}
        onPointerUp={() => { seekingRef.current = false; }}
        style={{ position: "absolute", left: 14, right: 14, bottom: 14, height: 18, display: "flex", alignItems: "center", zIndex: 3, cursor: "pointer", touchAction: "none" }}
      >
        <div style={{ position: "relative", width: "100%", height: 3, borderRadius: 2, background: "rgba(255,255,255,0.3)" }}>
          <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${progressPct}%`, background: "#fff", borderRadius: 2 }} />
          <div style={{ position: "absolute", top: "50%", left: `${progressPct}%`, width: 10, height: 10, marginTop: -5, marginLeft: -5, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 4px rgba(0,0,0,0.4)" }} />
        </div>
      </div>

      {commentsOpen && (
        <div onClick={(e) => e.stopPropagation()}>
          <CommentsSheet
            comments={comments}
            onAdd={addComment}
            onDelete={deleteComment}
            onClose={() => setCommentsOpen(false)}
            onOpenProfile={onOpenProfile}
            myAvatarGrad={myAvatarGrad}
            myAvatarImage={myAvatarImage}
            myUsername={myUsername}
            t={t}
          />
        </div>
      )}

      {actionError && (
        <button onClick={(event) => { event.stopPropagation(); setActionError(""); }} role="alert" style={{ position: "absolute", left: 14, right: 14, bottom: 78, zIndex: 5, padding: 10, borderRadius: 10, border: "1px solid rgba(255,255,255,0.3)", background: "rgba(20,20,20,0.9)", color: "#fff", font: "12px Inter, sans-serif" }}>
          {actionError} · tap to dismiss
        </button>
      )}
    </div>
  );
}

/* ---------------------------------------------------------
   SHARE SHEET — used by every Share icon in the app.
   Real functionality: sends to followers in-app, opens real
   platform share URLs (WhatsApp/X/Facebook/Telegram/Email),
   copies a real link, and — where supported — hands off to
   the device's actual native share sheet via the Web Share API.
--------------------------------------------------------- */
function ShareSheet({ contentLabel, onClose, onSendToPerson, t }) {
  const [toast, setToast] = useState("");
  const [sentTo, setSentTo] = useState([]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1700);
  };

  const shareUrl = typeof window !== "undefined" ? window.location.href : "https://converse.app";
  const shareText = contentLabel || "Check this out on Converse";
  const canNativeShare = typeof navigator !== "undefined" && !!navigator.share;

  const nativeShare = async () => {
    try {
      await navigator.share({ title: "Converse", text: shareText, url: shareUrl });
      onClose();
    } catch (e) {
      // cancelled — no-op
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast("Link copied");
    } catch (e) {
      showToast("Couldn't copy link");
    }
  };

  const openPlatform = (url) => window.open(url, "_blank", "noopener,noreferrer");

  const PLATFORMS = [
    { key: "whatsapp", label: "WhatsApp", color: "#25D366", icon: MessageCircle, action: () => openPlatform(`https://wa.me/?text=${encodeURIComponent(shareText + " " + shareUrl)}`) },
    { key: "twitter", label: "X", color: "#1a1a1a", icon: Hash, action: () => openPlatform(`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`) },
    { key: "facebook", label: "Facebook", color: "#1877F2", icon: Users, action: () => openPlatform(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`) },
    { key: "telegram", label: "Telegram", color: "#26A5E4", icon: Send, action: () => openPlatform(`https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`) },
    { key: "email", label: "Email", color: "#6B7280", icon: Mail, action: () => openPlatform(`mailto:?subject=${encodeURIComponent("Check this out on Converse")}&body=${encodeURIComponent(shareText + " " + shareUrl)}`) },
    { key: "copy", label: "Copy link", color: "#8A7BFF", icon: Link2, action: copyLink },
  ];

  const suggestedPeople = SEARCH_PEOPLE.slice(0, 7);

  const sendToPerson = (p) => {
    setSentTo((prev) => [...prev, p.username]);
    onSendToPerson?.(p);
    showToast(`Sent to ${p.username}`);
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 92, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, border: `1px solid ${t.surfaceBorder}`, padding: "8px 0 calc(20px + env(safe-area-inset-bottom))" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "6px auto 14px" }} />
        <div style={{ padding: "0 20px", fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 15, color: t.text, marginBottom: 14 }}>Share to</div>

        <div style={{ display: "flex", gap: 16, overflowX: "auto", padding: "0 20px 16px" }}>
          {suggestedPeople.map((p) => {
            const sent = sentTo.includes(p.username);
            return (
              <button key={p.username} onClick={() => sendToPerson(p)} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", flexShrink: 0, width: 60 }}>
                <div style={{ position: "relative" }}>
                  <Avatar initials={p.initials} grad={p.grad} size={52} t={t} />
                  {sent && (
                    <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <Check size={20} color="#fff" />
                    </div>
                  )}
                </div>
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: t.textDim, maxWidth: 58, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.username}</span>
              </button>
            );
          })}
        </div>

        <div style={{ height: 1, background: t.divider, margin: "0 20px 16px" }} />

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16, padding: "0 20px" }}>
          {PLATFORMS.map((pl) => {
            const Icon = pl.icon;
            return (
              <button key={pl.key} onClick={pl.action} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 7, background: "none", border: "none", cursor: "pointer" }}>
                <div style={{ width: 50, height: 50, borderRadius: 16, background: `${pl.color}22`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Icon size={21} color={pl.color} />
                </div>
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>{pl.label}</span>
              </button>
            );
          })}
          {canNativeShare && (
            <button onClick={nativeShare} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 7, background: "none", border: "none", cursor: "pointer" }}>
              <div style={{ width: 50, height: 50, borderRadius: 16, background: t.surface, border: `1px solid ${t.surfaceBorder}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <MoreHorizontal size={21} color={t.text} />
              </div>
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>More</span>
            </button>
          )}
        </div>

        <div style={{ padding: "18px 20px 0" }}>
          <button onClick={onClose} style={{ width: "100%", padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer", background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5 }}>
            Cancel
          </button>
        </div>

        {toast && (
          <div
            style={{
              position: "absolute",
              top: -50,
              left: "50%",
              transform: "translateX(-50%)",
              background: t.surfaceStrong,
              border: `1px solid ${t.surfaceBorder}`,
              backdropFilter: "blur(14px)",
              padding: "9px 16px",
              borderRadius: 20,
              fontFamily: "'Inter', sans-serif",
              fontSize: 12,
              color: t.text,
              whiteSpace: "nowrap",
              boxShadow: t.shadow,
            }}
          >
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}

function VideoFeedScreen({ videos, startIndex, onClose, onOpenProfile, myUsername, myAvatarGrad, myAvatarImage, onToggleLike, onLoadComments, onAddComment, onDeleteComment, onShare, onStartView, onCompleteView, onStartPromotedView, onCompletePromotedView, autoplay = true, dataSaver = false, t }) {
  const containerRef = useRef(null);
  const videoRefs = useRef({});
  const [likedMap, setLikedMap] = useState({});
  const [feedError, setFeedError] = useState("");
  const viewStates = useRef(new Map());

  useEffect(() => {
    if (!feedError) return undefined;
    const timer = window.setTimeout(() => setFeedError(""), 5000);
    return () => window.clearTimeout(timer);
  }, [feedError]);

  const finishView = (index) => {
    const state = viewStates.current.get(index);
    if (!state) return;
    state.active = false;
    clearTimeout(state.timer);
    viewStates.current.delete(index);
  };

  const beginView = (index) => {
    const post = videos[index];
    if (!post || viewStates.current.has(index)) return;
    const state = { active: true, completed: false, timer: null };
    viewStates.current.set(index, state);
    const isPromoted = Boolean(post.sponsored);
    const started = isPromoted
      ? onStartPromotedView(post.sponsorCampaignId, post.deliveryId)
      : onStartView(post.postId);
    started.then(({ viewSessionId, minimumWatchSeconds }) => {
      if (!state.active) {
        viewStates.current.delete(index);
        return;
      }
      state.timer = setTimeout(async () => {
        if (!state.active) return;
        try {
          const result = isPromoted
            ? await onCompletePromotedView(post.sponsorCampaignId, post.deliveryId)
            : await onCompleteView(post.postId, viewSessionId);
          state.completed = true;
          setFeedError(isPromoted
            ? (result.counted ? "" : "This paid view was already counted for today.")
            : (result.qualified ? "" : "This view was not counted as a qualified view."));
        } catch (error) {
          setFeedError(error.message);
          viewStates.current.delete(index);
        }
      }, Math.max(5, minimumWatchSeconds) * 1000);
    }).catch((error) => {
      viewStates.current.delete(index);
      setFeedError(error.message);
    });
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const child = el.children[startIndex];
    if (child) child.scrollIntoView({ behavior: "auto" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const idx = Number(entry.target.dataset.index);
          const videoEl = videoRefs.current[idx];
          if (!videoEl) return;
          if (entry.isIntersecting && entry.intersectionRatio > 0.6 && autoplay && !dataSaver) {
            videoEl.currentTime = 0;
            videoEl.play().then(() => beginView(idx)).catch(() => {});
          } else {
            videoEl.pause();
            finishView(idx);
          }
        });
      },
      { root: el, threshold: [0, 0.6, 1] }
    );
    Array.from(el.children).forEach((child) => observer.observe(child));
    return () => observer.disconnect();
  }, [videos, autoplay, dataSaver]);

  useEffect(() => () => {
    viewStates.current.forEach((state) => clearTimeout(state.timer));
    viewStates.current.clear();
  }, []);

  const toggleLike = async (post) => {
    const current = likedMap[post.id] ?? post.liked;
    const next = !current;
    setLikedMap((previous) => ({ ...previous, [post.id]: next }));
    try {
      const result = await onToggleLike(post.postId, next);
      setLikedMap((previous) => ({ ...previous, [post.id]: result.liked }));
      return result;
    } catch (error) {
      setLikedMap((previous) => ({ ...previous, [post.id]: current }));
      throw error;
    }
  };

  const likeIfNeeded = (post) => {
    const current = likedMap[post.id] ?? post.liked;
    return current ? Promise.resolve({ liked: true, count: post.likes }) : toggleLike(post);
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 75, background: "#000" }}>
      <div
        ref={containerRef}
        style={{
          height: "100%",
          overflowY: "auto",
          scrollSnapType: "y mandatory",
          WebkitOverflowScrolling: "touch",
        }}
      >
        {videos.map((post, i) => (
          <VideoFeedSlide
            key={post.id}
            post={post}
            index={i}
            videoRefs={videoRefs}
            liked={likedMap[post.id] ?? post.liked}
            onToggleLike={() => toggleLike(post)}
            onDoubleTap={() => likeIfNeeded(post)}
            onLoadComments={onLoadComments}
            onAddComment={onAddComment}
            onDeleteComment={onDeleteComment}
            onShare={onShare}
            onPlaybackStart={() => beginView(i)}
            onPlaybackEnd={() => finishView(i)}
            onOpenProfile={onOpenProfile}
            myUsername={myUsername}
            myAvatarGrad={myAvatarGrad}
            myAvatarImage={myAvatarImage}
            dataSaver={dataSaver}
            t={t}
          />
        ))}
      </div>

      {feedError && <div role="status" style={{ position: "absolute", left: 54, right: 14, top: 18, zIndex: 6, padding: "9px 12px", borderRadius: 10, background: "rgba(0,0,0,0.78)", color: "#fff", font: "11px Inter, sans-serif" }}>{feedError}</div>}
      <button
        onClick={onClose}
        style={{ position: "absolute", top: 24, left: 14, width: 34, height: 34, borderRadius: "50%", background: "rgba(255,255,255,0.15)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", zIndex: 5 }}
      >
        <X size={17} color="#fff" />
      </button>
    </div>
  );
}

/* ---------------------------------------------------------
   POST CARD
--------------------------------------------------------- */
function VoiceMessageBubble({ m, mine, t }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0); // 0-1

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const onTime = () => setProgress(el.duration ? el.currentTime / el.duration : 0);
    const onEnd = () => { setPlaying(false); setProgress(0); };
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("ended", onEnd);
    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("ended", onEnd);
    };
  }, []);

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) { el.pause(); setPlaying(false); }
    else { el.play(); setPlaying(true); }
  };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 120 }}>
      {m.audioUrl && <audio ref={audioRef} src={m.audioUrl} preload="metadata" />}
      <button
        onClick={m.audioUrl ? toggle : undefined}
        style={{ width: 26, height: 26, borderRadius: "50%", border: "none", background: mine ? "rgba(255,255,255,0.25)" : `${t.accent}22`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: m.audioUrl ? "pointer" : "default" }}
      >
        {playing ? (
          <Square size={9} color={mine ? "#fff" : t.accent} fill={mine ? "#fff" : t.accent} />
        ) : (
          <Play size={11} color={mine ? "#fff" : t.accent} fill={mine ? "#fff" : t.accent} />
        )}
      </button>
      <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 2 }}>
        {Array.from({ length: 16 }).map((_, i) => {
          const barActive = m.audioUrl && i / 16 <= progress;
          return (
            <span
              key={i}
              style={{
                width: 2,
                borderRadius: 2,
                height: 4 + ((i * 37) % 13),
                background: barActive ? (mine ? "#fff" : t.accent) : mine ? "rgba(255,255,255,0.75)" : t.textDim,
              }}
            />
          );
        })}
      </div>
      <span style={{ fontSize: 10.5, color: mine ? "rgba(255,255,255,0.85)" : t.textDim, fontFamily: "'Inter', sans-serif" }}>
        0:{String(m.duration).padStart(2, "0")}
      </span>
    </div>
  );
}

function CommentLikeButton({ initialLikes, t }) {
  const [liked, setLiked] = useState(false);
  const count = initialLikes + (liked ? 1 : 0);
  return (
    <button onClick={() => setLiked((l) => !l)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 2, flexShrink: 0 }}>
      <Heart size={13} color={liked ? "#FF3D5A" : t.textDim} fill={liked ? "#FF3D5A" : "none"} />
      {count > 0 && <span style={{ fontSize: 9.5, color: t.textDim, fontFamily: "'Inter', sans-serif" }}>{count}</span>}
    </button>
  );
}

const COMMENT_PHOTO_GRADS = [["#2b2118", "#5a3a22", "#FF9A56"], ["#1a1420", "#4a2a3a", "#FF3D9E"], ["#101c1a", "#204a3f", "#3FC7BE"]];
const COMMENT_VIDEO_GRADS = [["#0f1f2e", "#1c4f63", "#3FC7BE"], ["#201014", "#4a2030", "#FF6A3D"]];

function CommentsSheet({ comments, onAdd, onDelete, onClose, onOpenProfile, myAvatarGrad, myAvatarImage, myUsername, t }) {
  const [text, setText] = useState("");
  const [toast, setToast] = useState("");
  const scrollRef = useRef(null);
  const photoInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const voiceRec = useVoiceRecorder();

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [comments]);

  useEffect(() => {
    if (voiceRec.error) {
      setToast(voiceRec.error);
      setTimeout(() => setToast(""), 2200);
    }
  }, [voiceRec.error]);

  const submit = () => {
    if (!text.trim()) return;
    onAdd({ kind: "text", text: text.trim() });
    setText("");
  };

  const readAsDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const addPhoto = () => photoInputRef.current?.click();
  const addVideo = () => videoInputRef.current?.click();

  const handlePhotoFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const dataUrl = await readAsDataUrl(file);
    onAdd({ kind: "photo", image: dataUrl });
  };

  const handleVideoFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const dataUrl = await readAsDataUrl(file);
    onAdd({ kind: "video", video: dataUrl });
  };

  const finishRecording = async () => {
    const result = await voiceRec.stopRecording();
    if (result) onAdd({ kind: "voice", duration: result.duration, audioUrl: result.audioUrl });
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 80, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ width: "100%", height: "76%", display: "flex", flexDirection: "column", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, border: `1px solid ${t.surfaceBorder}` }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "10px auto 4px" }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 18px 12px", borderBottom: `1px solid ${t.divider}` }}>
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 15, color: t.text }}>Comments</span>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}>
            <X size={18} color={t.textDim} />
          </button>
        </div>

        <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: "12px 18px" }}>
          {comments.length === 0 ? (
            <div style={{ textAlign: "center", padding: "40px 20px", fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim }}>No comments yet — say something first.</div>
          ) : (
            comments.map((c) => (
              <div key={c.id} style={{ display: "flex", gap: 10, marginBottom: 16 }}>
                <button
                  onClick={() => c.user !== myUsername && onOpenProfile({ username: c.user, initials: c.initials, grad: c.grad })}
                  style={{ background: "none", border: "none", padding: 0, cursor: c.user !== myUsername ? "pointer" : "default", display: "flex" }}
                >
                  <Avatar initials={c.initials} grad={c.grad} image={c.image} size={32} t={t} />
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                    <button
                      onClick={() => c.user !== myUsername && onOpenProfile({ username: c.user, initials: c.initials, grad: c.grad })}
                      style={{ background: "none", border: "none", padding: 0, cursor: c.user !== myUsername ? "pointer" : "default" }}
                    >
                      <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 12.5, color: t.text }}>{c.user}</span>
                    </button>
                    <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: t.textDim }}>{c.time}</span>
                  </div>

                  {c.kind === "photo" ? (
                    <div style={{ width: 150, aspectRatio: "4/3", borderRadius: 10, marginTop: 6, overflow: "hidden" }}>
                      {c.image ? <img src={c.image} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <div style={{ width: "100%", height: "100%", background: `${t.accent}22` }} />}
                    </div>
                  ) : c.kind === "video" ? (
                    <div style={{ width: 150, aspectRatio: "4/3", borderRadius: 10, marginTop: 6, overflow: "hidden", background: "#000" }}>
                      {c.video && <video src={c.video} controls style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                    </div>
                  ) : c.kind === "voice" ? (
                    <div style={{ marginTop: 6, width: "fit-content" }}>
                      <VoiceMessageBubble m={c} mine={false} t={t} />
                    </div>
                  ) : (
                    <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, marginTop: 2, lineHeight: 1.4 }}>{c.text}</div>
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                  <CommentLikeButton initialLikes={c.likes} t={t} />
                  {c.user === myUsername && (
                    <button onClick={() => onDelete(c.id)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 0 }}>
                      <Trash2 size={13} color={t.textDim} />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <input ref={photoInputRef} type="file" accept="image/*" onChange={handlePhotoFile} style={{ display: "none" }} />
        <input ref={videoInputRef} type="file" accept="video/*" onChange={handleVideoFile} style={{ display: "none" }} />

        <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "10px 14px calc(12px + env(safe-area-inset-bottom))", borderTop: `1px solid ${t.divider}` }}>
          {voiceRec.recording ? (
            <>
              <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: 20, background: t.surface, border: `1px solid ${t.surfaceBorder}` }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#FF3D3D", animation: "convPulse 1s infinite" }} />
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.text }}>Recording… 0:{String(voiceRec.seconds).padStart(2, "0")}</span>
              </div>
              <button onClick={voiceRec.cancelRecording} style={{ width: 32, height: 32, borderRadius: "50%", border: "none", background: t.surface, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                <X size={15} color={t.textDim} />
              </button>
              <button onClick={finishRecording} style={{ width: 34, height: 34, borderRadius: "50%", border: "none", background: t.accent, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                <Send size={14} color="#fff" />
              </button>
            </>
          ) : (
            <>
              <Avatar initials="YOU" grad={myAvatarGrad} image={myAvatarImage} size={30} t={t} />
              <button onClick={addPhoto} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4, flexShrink: 0 }}>
                <ImageIcon size={18} color={t.textDim} />
              </button>
              <button onClick={addVideo} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4, flexShrink: 0 }}>
                <Camera size={18} color={t.textDim} />
              </button>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submit()}
                placeholder="Add a comment…"
                style={{ flex: 1, border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 20, padding: "9px 14px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", minWidth: 0 }}
              />
              {text.trim() ? (
                <button onClick={submit} style={{ width: 34, height: 34, borderRadius: "50%", border: "none", background: t.accent, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                  <Send size={14} color="#fff" />
                </button>
              ) : (
                <button onClick={voiceRec.startRecording} style={{ width: 34, height: 34, borderRadius: "50%", border: "none", background: t.surface, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                  <Mic size={16} color={t.textDim} />
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {toast && (
        <div
          style={{
            position: "absolute",
            bottom: 90,
            left: "50%",
            transform: "translateX(-50%)",
            background: t.surfaceStrong,
            border: `1px solid ${t.surfaceBorder}`,
            backdropFilter: "blur(14px)",
            padding: "9px 16px",
            borderRadius: 20,
            fontFamily: "'Inter', sans-serif",
            fontSize: 12,
            color: t.text,
            whiteSpace: "nowrap",
            boxShadow: t.shadow,
            zIndex: 95,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

function CarouselVideoItem({ src, isActive, postId, mediaIndex, filter = "none", dataSaver = false, onOpenVideoFeed }) {
  const videoRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const lastTapRef = useRef(0);
  const tapTimeoutRef = useRef(null);

  // pause automatically when this item scrolls out of view, so only the
  // item actually on screen can ever be playing
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (!isActive && !el.paused) {
      el.pause();
    }
  }, [isActive]);

  const togglePlayPause = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setPlaying(true);
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const handleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      clearTimeout(tapTimeoutRef.current);
      onOpenVideoFeed(postId, mediaIndex);
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
      tapTimeoutRef.current = setTimeout(() => togglePlayPause(), 280);
    }
  };

  return (
    <button onClick={handleTap} style={{ position: "relative", width: "100%", height: "100%", background: "#000", border: "none", padding: 0, cursor: "pointer", display: "block" }}>
      <video ref={videoRef} src={src} loop playsInline preload={dataSaver ? "none" : "metadata"} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} style={{ width: "100%", height: "100%", objectFit: "contain", background: "#000", filter }} />
      {!playing && (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.15)" }}>
          <div style={{ width: 48, height: 48, borderRadius: "50%", background: "rgba(255,255,255,0.22)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Play size={20} color="#fff" fill="#fff" style={{ marginLeft: 2 }} />
          </div>
        </div>
      )}
      <div style={{ position: "absolute", bottom: 8, left: 8, background: "rgba(0,0,0,0.5)", padding: "3px 7px", borderRadius: 10, fontFamily: "'Inter', sans-serif", fontSize: 9.5, color: "#fff" }}>
        Double-tap to view
      </div>
    </button>
  );
}

function PostMediaCarousel({ media, postId, onOpenVideoFeed, onDownload, canDownload, dataSaver = false, t }) {
  const containerRef = useRef(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el || !el.clientWidth) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    setActiveIndex(idx);
  };

  return (
    <div style={{ position: "relative", width: "100%", aspectRatio: "4/5", borderRadius: 16, overflow: "hidden", marginBottom: 12, background: "#000" }}>
      <div
        ref={containerRef}
        onScroll={handleScroll}
        style={{ display: "flex", width: "100%", height: "100%", overflowX: "auto", scrollSnapType: "x mandatory", WebkitOverflowScrolling: "touch" }}
      >
        {media.map((m, i) => (
          <div key={i} style={{ position: "relative", width: "100%", height: "100%", flexShrink: 0, scrollSnapAlign: "start" }}>
            {m.isVideo ? (
              <CarouselVideoItem src={m.dataUrl} isActive={i === activeIndex} postId={postId} mediaIndex={i} filter={m.filter} dataSaver={dataSaver} onOpenVideoFeed={onOpenVideoFeed} />
            ) : (
              <img src={m.dataUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", filter: m.filter || "none" }} />
            )}
            {canDownload && (
              <button
                onClick={(event) => { event.stopPropagation(); onDownload(m.dataUrl, m.isVideo, i); }}
                aria-label={`Download ${m.isVideo ? "video" : "picture"} with creator watermark`}
                title="Download with creator watermark"
                style={{ position: "absolute", right: 10, bottom: 10, zIndex: 3, width: 34, height: 34, borderRadius: "50%", border: "none", background: "rgba(0,0,0,0.62)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
              >
                <Download size={16} color="#fff" />
              </button>
            )}
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", top: 10, right: 10, background: "rgba(0,0,0,0.45)", color: "#fff", fontSize: 10.5, fontWeight: 600, padding: "3px 9px", borderRadius: 20, fontFamily: "'Inter', sans-serif" }}>
        {activeIndex + 1}/{media.length}
      </div>
      <div style={{ position: "absolute", bottom: 8, left: "50%", transform: "translateX(-50%)", display: "flex", gap: 4 }}>
        {media.map((_, i) => (
          <span key={i} style={{ width: 5, height: 5, borderRadius: "50%", background: i === activeIndex ? "#fff" : "rgba(255,255,255,0.4)" }} />
        ))}
      </div>
    </div>
  );
}

function InlineVideoPost({ post, onOpenVideoFeed, dataSaver = false, t }) {
  const videoRef = useRef(null);
  const lastTapRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [ended, setEnded] = useState(false);

  const handleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      // double tap — open the full TikTok-style feed
      videoRef.current?.pause();
      setPlaying(false);
      onOpenVideoFeed(post.id, 0);
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;
    // single tap — just play/pause right here in the feed, no navigation
    const el = videoRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      if (ended) el.currentTime = 0;
      setMuted(false);
      el.play().catch(() => {});
      setPlaying(true);
    }
  };

  return (
    <button
      onClick={handleTap}
      style={{ position: "relative", width: "100%", aspectRatio: "4/5", borderRadius: 16, overflow: "hidden", marginBottom: 12, background: "#000", border: "none", padding: 0, cursor: "pointer", display: "block" }}
    >
      <video
        ref={videoRef}
        src={post.video}
        muted={muted}
        playsInline
        preload={dataSaver ? "none" : "metadata"}
        onPlay={() => setEnded(false)}
        onEnded={() => { setPlaying(false); setEnded(true); playVideoEndSound(); }}
        onPause={() => setPlaying(false)}
        style={{ width: "100%", height: "100%", objectFit: "contain", background: "#000", filter: post.filterCss || "none" }}
      />
      {ended && (
        <div className="video-end-card" style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6, background: "#000", color: "#fff", fontFamily: "'Inter', sans-serif", fontSize: 12.5, fontWeight: 600 }}>
          <img src="/brand-mark.png" alt="" style={{ width: 100, height: 68, objectFit: "contain" }} />
          <span>@{post.user}</span>
          <span style={{ fontSize: 10, opacity: 0.75 }}>Tap to replay</span>
        </div>
      )}
      {!playing && (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.15)" }}>
          <div style={{ width: 56, height: 56, borderRadius: "50%", background: "rgba(255,255,255,0.22)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Play size={22} color="#fff" fill="#fff" style={{ marginLeft: 3 }} />
          </div>
        </div>
      )}
      <div style={{ position: "absolute", bottom: 10, right: 10, background: "rgba(0,0,0,0.5)", padding: "4px 8px", borderRadius: 12, fontFamily: "'Inter', sans-serif", fontSize: 10, color: "#fff" }}>
        Double-tap to view
      </div>
    </button>
  );
}

function PostCard({ post, onOpenProfile, myUsername, myAvatarGrad, myAvatarImage, onEditPost, onDeletePost, onToggleLike, onToggleSave, onToggleRepost, onLoadComments, onAddComment, onDeleteComment, onOpenVideoFeed, onUseSound, dataSaver = false, t }) {
  const [liked, setLiked] = useState(post.liked || false);
  const [saved, setSaved] = useState(post.saved || false);
  const [reposted, setReposted] = useState(post.reposted || false);
  const [comments, setComments] = useState([]);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [downloadingMedia, setDownloadingMedia] = useState(false);
  const [toast, setToast] = useState("");
  const displayedCommentCount = post.comments;
  const isMine = post.user === myUsername;
  const postTypeLabel = post.type === "video" ? "REEL"
    : post.type === "text" ? "WRITE-UP"
      : post.type === "carousel" ? "PHOTO SET" : "PHOTO";

  useEffect(() => {
    setLiked(post.liked || false);
    setSaved(post.saved || false);
    setReposted(post.reposted || false);
  }, [post.liked, post.saved, post.reposted]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1600);
  };

  const addComment = async (payload) => {
    try {
      const comment = await onAddComment(post.id, payload);
      setComments((previous) => [...previous, comment]);
    } catch (error) {
      showToast(error.message);
    }
  };

  const deleteComment = async (commentId) => {
    try {
      await onDeleteComment(post.id, commentId);
      setComments((previous) => previous.filter((comment) => comment.id !== commentId));
      showToast("Comment deleted");
    } catch (error) {
      showToast(error.message);
    }
  };

  const openComments = async () => {
    setCommentsOpen(true);
    try {
      setComments(await onLoadComments(post.id));
    } catch (error) {
      showToast(error.message);
    }
  };

  const downloadPostMedia = async (src, isVideo, index = 0) => {
    if (downloadingMedia) return;
    setDownloadingMedia(true);
    try {
      await downloadWithCreatorWatermark(src, post.user, isVideo, `post-${post.id}-${index + 1}`);
      showToast("Saved with the creator watermark");
    } catch (error) {
      showToast(error.message);
    } finally {
      setDownloadingMedia(false);
    }
  };

  const openAuthor = () => onOpenProfile({ id: post.userId, username: post.user, name: post.name, initials: post.initials, grad: post.avatarGrad, verified: post.verified });

  return (
    <div style={{ borderBottom: `1px solid ${t.divider}`, padding: "14px 16px 16px", position: "relative" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <button onClick={openAuthor} style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex" }}>
          <Avatar initials={post.initials} grad={post.avatarGrad} image={post.avatarImage} size={38} t={t} />
        </button>
        <button onClick={openAuthor} style={{ flex: 1, minWidth: 0, background: "none", border: "none", cursor: "pointer", padding: 0, textAlign: "left" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>{post.user}</span>
            <VerifiedDot kind={post.verified} />
          </div>
          <span style={{ fontSize: 11.5, color: t.textDim }}>
            <span style={{ display: "inline-block", marginRight: 5, padding: "2px 5px", borderRadius: 5, background: `${t.accent}20`, color: t.accent, fontSize: 9, fontWeight: 700, letterSpacing: "0.04em" }}>{postTypeLabel}</span>
            {post.time} ago{post.location ? ` · ${post.location}` : ""}
            {post.sponsored ? " · Sponsored" : ""}
          </span>
        </button>
        <button onClick={() => (isMine ? setMenuOpen(true) : showToast("More options aren't available for other people's posts yet"))} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 2 }}>
          <MoreHorizontal size={18} color={t.textDim} />
        </button>
      </div>

      {post.music && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <Radio size={12} color={t.accent2} />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.accent2, fontWeight: 600 }}>{post.music.title} · {post.music.artist}</span>
          {post.music.audioUrl && <audio controls preload="none" src={post.music.audioUrl} aria-label={`Play ${post.music.title}`} style={{ width: "100%", height: 34 }} />}
          {post.music.reusable && post.music.audioUrl && <button onClick={() => onUseSound(post.music)} style={{ padding: "5px 9px", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 10.5, fontWeight: 600, cursor: "pointer" }}>Use this sound</button>}
        </div>
      )}

      {post.caption && <p style={{ fontFamily: "'Inter', sans-serif", fontSize: 14, lineHeight: 1.5, color: t.text, margin: "0 0 12px" }}>{post.caption}</p>}

      {post.tagged && post.tagged.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
          {post.tagged.map((u) => (
            <button key={u} onClick={() => onOpenProfile(findPerson(u))} style={{ display: "flex", alignItems: "center", gap: 3, background: "none", border: "none", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.accent, fontWeight: 600 }}>
              <AtSign size={10} /> {u}
            </button>
          ))}
        </div>
      )}

      {post.media && post.media.length > 1 ? (
        <PostMediaCarousel media={post.media} postId={post.id} onOpenVideoFeed={onOpenVideoFeed} onDownload={downloadPostMedia} canDownload={!isMine} dataSaver={dataSaver} t={t} />
      ) : post.image ? (
        <div style={{ position: "relative", width: "100%", aspectRatio: "4/5", borderRadius: 16, overflow: "hidden", marginBottom: 12 }}>
          <img src={post.image} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", filter: post.filterCss || "none" }} />
        </div>
      ) : post.video ? (
        <InlineVideoPost post={post} onOpenVideoFeed={onOpenVideoFeed} dataSaver={dataSaver} t={t} />
      ) : null}

      {!post.image && !post.video && (post.type === "photo" || post.type === "carousel" || post.type === "video") && (
        <div
          style={{
            position: "relative",
            width: "100%",
            aspectRatio: "4/3",
            borderRadius: 16,
            overflow: "hidden",
            background: `linear-gradient(155deg, ${post.grad[0]}, ${post.grad[1]} 55%, ${post.grad[2]})`,
            marginBottom: 12,
          }}
        >
          {post.type === "carousel" && (
            <div style={{ position: "absolute", top: 10, right: 10, background: "rgba(0,0,0,0.4)", color: "#fff", fontSize: 10.5, padding: "3px 8px", borderRadius: 20, fontFamily: "'Inter', sans-serif" }}>
              1/3
            </div>
          )}
          {post.type === "video" && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div style={{ width: 52, height: 52, borderRadius: "50%", background: "rgba(255,255,255,0.18)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Play size={20} color="#fff" fill="#fff" style={{ marginLeft: 2 }} />
              </div>
            </div>
          )}
        </div>
      )}

      {post.type === "poll" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
          {post.poll.map((opt, i) => (
            <div key={i} style={{ position: "relative", borderRadius: 10, overflow: "hidden", border: `1px solid ${t.surfaceBorder}`, padding: "10px 12px" }}>
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  width: `${opt.pct}%`,
                  background: i === 0 ? `${t.accent}22` : `${t.accent2}22`,
                  transition: "width 0.6s ease",
                }}
              />
              <div style={{ position: "relative", display: "flex", justifyContent: "space-between", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text }}>
                <span>{opt.label}</span>
                <span style={{ fontWeight: 600 }}>{opt.pct}%</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        <button onClick={async () => {
          try {
            const updated = await onToggleLike(post.id, !liked);
            setLiked(updated.liked);
          } catch (error) {
            showToast(error.message);
          }
        }} style={{ display: "flex", alignItems: "center", gap: 5, background: "none", border: "none", cursor: "pointer" }}>
          <Heart size={19} color={liked ? "#FF3D5A" : t.textDim} fill={liked ? "#FF3D5A" : "none"} style={{ transition: "all 0.15s" }} />
          <span style={{ fontSize: 12.5, color: t.textDim, fontFamily: "'Inter', sans-serif" }}>{post.likes}</span>
        </button>
        <button onClick={openComments} style={{ display: "flex", alignItems: "center", gap: 5, background: "none", border: "none", cursor: "pointer" }}>
          <MessageSquare size={18} color={t.textDim} />
          <span style={{ fontSize: 12.5, color: t.textDim, fontFamily: "'Inter', sans-serif" }}>{displayedCommentCount}</span>
        </button>
        <button
          onClick={async () => {
            try {
              const result = await onToggleRepost(post.id, !reposted);
              setReposted(result.reposted);
              showToast(result.reposted ? "Reposted to your profile" : "Repost removed");
            } catch (error) {
              showToast(error.message);
            }
          }}
          style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}
        >
          <Repeat2 size={19} color={reposted ? t.accent2 : t.textDim} />
        </button>
        <button onClick={() => setShareOpen(true)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}>
          <Share2 size={17} color={t.textDim} />
        </button>
        {!isMine && !post.media?.length && (post.image || post.video) && (
          <button
            onClick={() => downloadPostMedia(post.video || post.image, Boolean(post.video))}
            disabled={downloadingMedia}
            aria-label="Download with creator watermark"
            title="Download with creator watermark"
            style={{ background: "none", border: "none", cursor: downloadingMedia ? "wait" : "pointer", display: "flex", opacity: downloadingMedia ? 0.55 : 1 }}
          >
            <Download size={17} color={t.textDim} />
          </button>
        )}
        <div style={{ flex: 1 }} />
        <button onClick={async () => {
          try {
            const result = await onToggleSave(post.id, !saved);
            setSaved(result.saved);
          } catch (error) {
            showToast(error.message);
          }
        }} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}>
          <Bookmark size={17} color={saved ? t.accent : t.textDim} fill={saved ? t.accent : "none"} />
        </button>
      </div>

      {commentsOpen && <CommentsSheet comments={comments} onAdd={addComment} onDelete={deleteComment} onClose={() => setCommentsOpen(false)} onOpenProfile={onOpenProfile} myAvatarGrad={myAvatarGrad} myAvatarImage={myAvatarImage} myUsername={myUsername} t={t} />}

      {shareOpen && <ShareSheet contentLabel={post.caption || `${post.user}'s post`} onClose={() => setShareOpen(false)} t={t} />}

      {menuOpen && (
        <div style={{ position: "absolute", inset: 0, zIndex: 85, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={() => setMenuOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 22, borderTopRightRadius: 22, border: `1px solid ${t.surfaceBorder}`, padding: "8px 18px calc(20px + env(safe-area-inset-bottom))" }}>
            <div style={{ width: 34, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "6px auto 10px" }} />
            <button onClick={() => { setMenuOpen(false); onEditPost(post.id); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left", borderBottom: `1px solid ${t.divider}` }}>
              <Pencil size={16} color={t.text} />
              <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>Edit post</span>
            </button>
            <button onClick={() => { setMenuOpen(false); onDeletePost(post.id); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
              <Trash2 size={16} color="#FF4D4D" />
              <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: "#FF4D4D" }}>Delete post</span>
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div
          style={{
            position: "absolute",
            bottom: 100,
            left: "50%",
            transform: "translateX(-50%)",
            background: t.surfaceStrong,
            border: `1px solid ${t.surfaceBorder}`,
            backdropFilter: "blur(14px)",
            padding: "9px 16px",
            borderRadius: 20,
            fontFamily: "'Inter', sans-serif",
            fontSize: 12,
            color: t.text,
            whiteSpace: "nowrap",
            boxShadow: t.shadow,
            zIndex: 95,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------
   HOME SCREEN
--------------------------------------------------------- */
function HomeScreen({ t, posts, onOpenProfile, myUsername, myAvatarGrad, myAvatarImage, onEditPost, onDeletePost, onToggleLike, onToggleSave, onToggleRepost, onLoadComments, onAddComment, onDeleteComment, onOpenVideoFeed, onUseSound, dataSaver = false }) {
  return (
    <div>
      {posts.map((p) => (
        <PostCard key={p.id} post={p} onOpenProfile={onOpenProfile} myUsername={myUsername} myAvatarGrad={myAvatarGrad} myAvatarImage={myAvatarImage} onEditPost={onEditPost} onDeletePost={onDeletePost} onToggleLike={onToggleLike} onToggleSave={onToggleSave} onToggleRepost={onToggleRepost} onLoadComments={onLoadComments} onAddComment={onAddComment} onDeleteComment={onDeleteComment} onOpenVideoFeed={onOpenVideoFeed} onUseSound={onUseSound} dataSaver={dataSaver} t={t} />
      ))}
      <div style={{ padding: 28, textAlign: "center" }}>
        <span style={{ fontSize: 12, color: t.textDim, fontFamily: "'Inter', sans-serif" }}>You're all caught up ✨</span>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------
   CHATS — LIST
--------------------------------------------------------- */
function timeAgoShort(t) {
  return t;
}

function NewChatSheet({ onClose, mode, setMode, chats, onCreate, onCreateGroup, t }) {
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [groupName, setGroupName] = useState("");
  const [groupDescription, setGroupDescription] = useState("");
  const [groupError, setGroupError] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searching, setSearching] = useState(false);
  const existingUsernames = chats.filter((chat) => !chat.isGroup).map((chat) => chat.name);

  useEffect(() => {
    if (!["direct", "group"].includes(mode)) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      apiRequest(`/api/users/search?q=${encodeURIComponent(query)}`)
        .then(({ users }) => {
          if (!cancelled) setCandidates(users.map(personFromApi));
        })
        .catch((error) => {
          if (cancelled) return;
          setCandidates([]);
          setSearchError(error.message);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mode, query]);

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 90, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ width: "100%", maxHeight: "82%", display: "flex", flexDirection: "column", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, border: `1px solid ${t.surfaceBorder}` }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "12px auto 6px" }} />
        {mode === "menu" && (
          <div style={{ padding: "8px 20px calc(22px + env(safe-area-inset-bottom))" }}>
            <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 17, color: t.text, marginBottom: 14 }}>New</div>
            <button onClick={() => {
              setSearchError("");
              setSearching(true);
              setMode("direct");
            }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
              <MessageCircle size={17} color={t.accent} />
              <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14, color: t.text }}>New message</span>
            </button>
            <button onClick={() => {
              setSearchError("");
              setSearching(true);
              setMode("group");
            }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "13px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
              <Users size={17} color={t.accent} />
              <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14, color: t.text }}>Create group</span>
            </button>
            <button onClick={onClose} style={{ width: "100%", marginTop: 16, padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer", background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5 }}>
              Cancel
            </button>
          </div>
        )}
        {mode === "direct" && (
          <div style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 20px 12px" }}>
              <button onClick={() => setMode("menu")} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}><ChevronLeft size={20} color={t.text} /></button>
              <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>New message</span>
            </div>
            <div style={{ overflowY: "auto", padding: "0 20px calc(22px + env(safe-area-inset-bottom))" }}>
              <input value={query} onChange={(event) => {
                setQuery(event.target.value);
                setSearchError("");
                setSearching(true);
              }} placeholder="Search people" style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "10px 13px", marginBottom: 10, fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, outline: "none" }} />
              {searching && <div role="status" style={{ padding: "16px 0", color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 12 }}>Searching…</div>}
              {searchError && <div role="alert" style={{ padding: "12px 0", color: "#FF6A6A", fontFamily: "'Inter', sans-serif", fontSize: 12 }}>{searchError}</div>}
              {!searching && !searchError && candidates.length === 0 && <div style={{ padding: "16px 0", color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 12 }}>No accounts found.</div>}
              {candidates.map((person) => (
                <button key={person.id} onClick={() => onCreate(person)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "9px 0", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                  <Avatar initials={person.initials} grad={person.grad} image={person.avatarImage} size={38} t={t} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>{person.username}</span>
                    <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>{person.name}</div>
                  </div>
                  {existingUsernames.includes(person.username) && <span style={{ fontSize: 10.5, color: t.textDim, fontFamily: "'Inter', sans-serif" }}>Open chat</span>}
                </button>
              ))}
            </div>
          </div>
        )}
        {mode === "group" && (
          <div style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 20px 12px" }}>
              <button onClick={() => setMode("menu")} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}><ChevronLeft size={20} color={t.text} /></button>
              <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>Create group</span>
            </div>
            <div style={{ overflowY: "auto", padding: "0 20px calc(22px + env(safe-area-inset-bottom))" }}>
              <input value={groupName} onChange={(event) => setGroupName(event.target.value)} maxLength={80} placeholder="Group name" style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "10px 13px", marginBottom: 8, fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, outline: "none" }} />
              <input value={groupDescription} onChange={(event) => setGroupDescription(event.target.value)} maxLength={500} placeholder="Description (optional)" style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "10px 13px", marginBottom: 10, fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, outline: "none" }} />
              <input value={query} onChange={(event) => {
                setQuery(event.target.value);
                setSearchError("");
                setSearching(true);
              }} placeholder="Add members" style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "10px 13px", marginBottom: 10, fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, outline: "none" }} />
              {selectedMembers.length > 0 && <div style={{ marginBottom: 8, color: t.accent, fontFamily: "'Inter', sans-serif", fontSize: 12 }}>{selectedMembers.length} member{selectedMembers.length === 1 ? "" : "s"} selected</div>}
              {!searching && !searchError && candidates.length === 0 && <div style={{ padding: "10px 0", color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 12 }}>No accounts available to add. Try searching by username.</div>}
              {searching && <div role="status" style={{ padding: "16px 0", color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 12 }}>Searching…</div>}
              {searchError && <div role="alert" style={{ padding: "12px 0", color: "#FF6A6A", fontFamily: "'Inter', sans-serif", fontSize: 12 }}>{searchError}</div>}
              {groupError && <div role="alert" style={{ padding: "10px 0", color: "#FF6A6A", fontFamily: "'Inter', sans-serif", fontSize: 12 }}>{groupError}</div>}
              {candidates.map((person) => {
                const selected = selectedMembers.some((member) => member.id === person.id);
                return (
                  <button key={person.id} onClick={() => setSelectedMembers((previous) => selected ? previous.filter((member) => member.id !== person.id) : [...previous, person])} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "9px 0", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                    <Avatar initials={person.initials} grad={person.grad} image={person.avatarImage} size={38} t={t} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>{person.username}</span>
                      <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>{person.name}</div>
                    </div>
                    <Check size={17} color={selected ? t.accent : t.textDim} />
                  </button>
                );
              })}
              <button disabled={!groupName.trim() || selectedMembers.length === 0 || creatingGroup} onClick={async () => {
                setCreatingGroup(true);
                setGroupError("");
                try {
                  const result = await onCreateGroup({ name: groupName.trim(), description: groupDescription.trim(), memberIds: selectedMembers.map((member) => member.id) });
                  if (result !== true) setGroupError(typeof result === "string" ? result : "Group could not be created. Please try again.");
                } catch (error) {
                  setGroupError(error.message || "Group could not be created. Please try again.");
                } finally {
                  setCreatingGroup(false);
                }
              }} style={{ width: "100%", marginTop: 12, padding: "12px 0", borderRadius: 14, border: "none", cursor: groupName.trim() && selectedMembers.length && !creatingGroup ? "pointer" : "default", opacity: groupName.trim() && selectedMembers.length && !creatingGroup ? 1 : 0.5, background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13.5 }}>
                {creatingGroup ? "Creating…" : "Create group"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ChatListScreen({ chats, onOpen, onCreate, onCreateGroup, stories, storyActions, t }) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [mode, setMode] = useState("menu");

  const openSheet = () => {
    setMode("menu");
    setSheetOpen(true);
  };

  const handleCreate = async (newChat) => {
    const created = await onCreate(newChat);
    if (created !== false) setSheetOpen(false);
  };

  return (
    <div style={{ position: "relative" }}>
      <StoriesRow t={t} {...storyActions} myStories={stories} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", padding: "10px 16px 2px" }}>
        <button onClick={openSheet} style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", padding: "6px 4px" }}>
          <Edit3 size={16} color={t.accent} />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, fontWeight: 600, color: t.accent }}>New</span>
        </button>
      </div>

      {chats.length === 0 ? (
        <StubScreen icon={MessageCircle} title="No messages yet" body="When you start a conversation, it'll show up here." t={t} />
      ) : (
        chats.map((c) => {
          const last = c.messages[c.messages.length - 1];
          if (!last) {
            return (
              <button key={c.id} onClick={() => onOpen(c.id)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", background: "none", border: "none", borderBottom: `1px solid ${t.divider}`, cursor: "pointer", textAlign: "left" }}>
                <Avatar initials={c.initials} grad={c.grad} image={c.avatarImage} size={48} t={t} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14, color: t.text }}>{c.name}</span>
                  <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim }}>Say hi 👋</div>
                </div>
              </button>
            );
          }
          return (
            <button
              key={c.id}
              onClick={() => onOpen(c.id)}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "12px 16px",
                background: "none",
                border: "none",
                borderBottom: `1px solid ${t.divider}`,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <div style={{ position: "relative" }}>
                <Avatar initials={c.initials} grad={c.grad} image={c.avatarImage} size={48} t={t} />
                {c.isGroup ? (
                  <div style={{ position: "absolute", bottom: -2, right: -2, width: 18, height: 18, borderRadius: "50%", background: t.accent, border: `2px solid ${t.bg}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Users size={9} color="#fff" />
                  </div>
                ) : (
                  c.online && (
                    <div style={{ position: "absolute", bottom: 0, right: 0, width: 12, height: 12, borderRadius: "50%", background: "#2ECC71", border: `2px solid ${t.bg}` }} />
                  )
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 2 }}>
                  <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14, color: t.text }}>{c.name}</span>
                  <span style={{ fontSize: 11, color: t.textDim, fontFamily: "'Inter', sans-serif" }}>{timeAgoShort(last.time)}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  {c.typingNow ? (
                    <span style={{ fontSize: 12.5, color: t.accent, fontFamily: "'Inter', sans-serif", fontStyle: "italic" }}>typing…</span>
                  ) : (
                    <>
                      {last.from === "me" && !last.system && (
                        last.status === "read"
                          ? <CheckCheck size={13} color={t.accent2} style={{ flexShrink: 0 }} />
                          : <Check size={13} color={t.textDim} style={{ flexShrink: 0 }} />
                      )}
                      <span
                        style={{
                          fontSize: 12.5,
                          color: t.textDim,
                          fontFamily: "'Inter', sans-serif",
                          fontStyle: last.system ? "italic" : "normal",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {last.voice
                          ? "🎙️ Voice note"
                          : last.kind === "photo"
                          ? "📷 Photo"
                          : last.kind === "file"
                          ? `📎 ${last.fileName}`
                          : last.kind === "location"
                          ? "📍 Live location"
                          : last.kind === "poll"
                          ? `📊 ${last.question}`
                          : last.text}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </button>
          );
        })
      )}

      {sheetOpen && <NewChatSheet onClose={() => setSheetOpen(false)} mode={mode} setMode={setMode} chats={chats} onCreate={handleCreate} onCreateGroup={async (data) => {
        const created = await onCreateGroup(data);
        if (created === true) setSheetOpen(false);
        return created;
      }} t={t} />}
    </div>
  );
}

/* ---------------------------------------------------------
   CHATS — CONVERSATION
--------------------------------------------------------- */
function CallOverlay({ chat, kind, onEnd, t }) {
  const [seconds, setSeconds] = useState(0);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const connectTimer = setTimeout(() => setConnected(true), 1600);
    return () => clearTimeout(connectTimer);
  }, []);
  useEffect(() => {
    if (!connected) return;
    const iv = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(iv);
  }, [connected]);
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 60,
        background: "linear-gradient(160deg, #14100e, #0A0A0C)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "70px 0 50px",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
        <Avatar initials={chat.initials} grad={chat.grad} size={92} t={t} />
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontFamily: "'Space Grotesk', sans-serif", fontWeight: 600, fontSize: 20, color: "#F3F1EE" }}>
          {chat.name} {!chat.isGroup && <VerifiedDot kind={chat.verified} />}
        </div>
        <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: "#9A98A0" }}>
          {connected ? `${kind === "video" ? "Video call" : "Voice call"} · ${mm}:${ss}` : "Calling…"}
        </div>
      </div>
      <button
        onClick={onEnd}
        style={{
          width: 60,
          height: 60,
          borderRadius: "50%",
          background: "#FF3D3D",
          border: "none",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          boxShadow: "0 10px 26px rgba(255,61,61,0.4)",
        }}
      >
        <Phone size={24} color="#fff" style={{ transform: "rotate(135deg)" }} />
      </button>
    </div>
  );
}

function AttachSheet({ onClose, onPick, dataSaver = false, t }) {
  const [step, setStep] = useState("menu");
  const [question, setQuestion] = useState("");
  const [opt1, setOpt1] = useState("");
  const [opt2, setOpt2] = useState("");
  const photoInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const fileInputRef = useRef(null);

  const OPTIONS = [
    { key: "photo", label: "Photo", icon: ImageIcon, color: "#3D7EFF" },
    { key: "camera", label: "Camera", icon: Camera, color: "#3FC7BE" },
    { key: "video", label: "Video", icon: Clapperboard, color: "#3FC7BE" },
    { key: "file", label: "File", icon: FileType, color: "#8A7BFF" },
    { key: "poll", label: "Poll", icon: BarChart2, color: t.accent },
    { key: "location", label: "Location", icon: MapPin, color: "#FF3D5A" },
    { key: "contact", label: "Contact", icon: Contact, color: "#FFC93D" },
    { key: "gif", label: "GIF", icon: Film, color: "#FF6A3D" },
    { key: "sticker", label: "Sticker", icon: Smile, color: "#FF3D9E" },
  ];

  const handleTap = (key) => {
    if (key === "poll") { setStep("poll"); return; }
    if (key === "sticker") { setStep("sticker"); return; }
    if (key === "contact") {
      const contactsApi = navigator.contacts;
      if (contactsApi?.select) {
        contactsApi.select(["name", "tel", "email"], { multiple: false })
          .then((contacts) => {
            const contact = contacts?.[0];
            if (!contact) return;
            onPick("contact", {
              name: contact.name?.[0] || "",
              tel: contact.tel?.[0] || "",
              email: contact.email?.[0] || "",
            });
          })
          .catch((error) => {
            if (error.name !== "AbortError") onPick("contact-error", { message: "Couldn't open your contacts. You can send the contact details as a message instead." });
          });
      } else {
        onPick("contact-error", { message: "Contact sharing isn't supported by this browser. You can send contact details as a message instead." });
      }
      return;
    }
    if (key === "photo") { photoInputRef.current?.click(); return; }
    if (key === "camera") { cameraInputRef.current?.click(); return; }
    if (key === "video") { videoInputRef.current?.click(); return; }
    if (key === "file") { fileInputRef.current?.click(); return; }
    onPick(key);
  };

  const readAsDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const formatFileSize = (bytes) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const handlePhotoFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const dataUrl = await prepareImageUpload(file, dataSaver);
    onPick("photo", { image: dataUrl });
  };

  const handleVideoFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const dataUrl = await readAsDataUrl(file);
    onPick("video", { video: dataUrl });
  };

  const handleGenericFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const dataUrl = await readAsDataUrl(file);
    onPick("file", { fileName: file.name, fileSize: formatFileSize(file.size), fileUrl: dataUrl });
  };

  const createPoll = () => {
    if (!question.trim() || !opt1.trim() || !opt2.trim()) return;
    onPick("poll", { question: question.trim(), options: [{ label: opt1.trim(), votes: 0 }, { label: opt2.trim(), votes: 0 }] });
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 90, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <input ref={photoInputRef} type="file" accept="image/*" onChange={handlePhotoFile} style={{ display: "none" }} />
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" onChange={handlePhotoFile} style={{ display: "none" }} />
      <input ref={videoInputRef} type="file" accept="video/*" onChange={handleVideoFile} style={{ display: "none" }} />
      <input ref={fileInputRef} type="file" onChange={handleGenericFile} style={{ display: "none" }} />
      <div style={{ width: "100%", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, border: `1px solid ${t.surfaceBorder}`, padding: "8px 20px calc(22px + env(safe-area-inset-bottom))" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "6px auto 14px" }} />

        {step === "menu" ? (
          <>
            <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text, marginBottom: 14 }}>Share</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
              {OPTIONS.map((o) => {
                const Icon = o.icon;
                return (
                  <button key={o.key} onClick={() => handleTap(o.key)} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 7, background: "none", border: "none", cursor: "pointer" }}>
                    <div style={{ width: 50, height: 50, borderRadius: 16, background: `${o.color}1f`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <Icon size={21} color={o.color} />
                    </div>
                    <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>{o.label}</span>
                  </button>
                );
              })}
            </div>
            <button onClick={onClose} style={{ width: "100%", marginTop: 20, padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer", background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5 }}>
              Cancel
            </button>
          </>
        ) : step === "sticker" ? (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
              <button onClick={() => setStep("menu")} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}><ChevronLeft size={20} color={t.text} /></button>
              <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>Choose a sticker</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8 }}>
              {["😀", "😂", "🥹", "😍", "😎", "🤔", "🥳", "😭", "🤝", "❤️", "🔥", "✨", "🎉", "👍", "👀", "🌈", "💯", "🙌"].map((emoji) => (
                <button key={emoji} onClick={() => onPick("sticker", { emoji })} aria-label={`Send ${emoji} sticker`} style={{ fontSize: 28, border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "8px 0", cursor: "pointer" }}>{emoji}</button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
              <button onClick={() => setStep("menu")} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}><ChevronLeft size={20} color={t.text} /></button>
              <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>Create poll</span>
            </div>
            {[
              { value: question, set: setQuestion, ph: "Ask a question…" },
              { value: opt1, set: setOpt1, ph: "Option 1" },
              { value: opt2, set: setOpt2, ph: "Option 2" },
            ].map((f, i) => (
              <input
                key={i}
                value={f.value}
                onChange={(e) => f.set(e.target.value)}
                placeholder={f.ph}
                style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "10px 13px", fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, outline: "none", marginBottom: 10 }}
              />
            ))}
            <button
              onClick={createPoll}
              disabled={!question.trim() || !opt1.trim() || !opt2.trim()}
              style={{
                width: "100%",
                marginTop: 4,
                padding: "13px 0",
                borderRadius: 14,
                border: "none",
                cursor: !question.trim() || !opt1.trim() || !opt2.trim() ? "default" : "pointer",
                opacity: !question.trim() || !opt1.trim() || !opt2.trim() ? 0.5 : 1,
                background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
                color: "#fff",
                fontFamily: "'Inter', sans-serif",
                fontWeight: 700,
                fontSize: 14,
              }}
            >
              Send poll
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function ChatOptionsSheet({ chat, appearance, onClose, onUpdateChat, onUpdateAppearance, onClearChat, onBack, t }) {
  const [confirmAction, setConfirmAction] = useState(null); // 'block' | 'report' | 'clear'
  const [toast, setToast] = useState("");
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1600);
  };

  const toggle = (key) => onUpdateChat(chat.id, { [key]: !chat[key] });

  const TOGGLES = [
    { key: "muted", label: "Mute notifications", icon: VolumeX, desc: "You won't get alerts for new messages" },
    { key: "restricted", label: "Restrict account", icon: ShieldOff, desc: "They won't know they're restricted" },
    { key: "disappearing", label: "Disappearing messages", icon: Clock, desc: "New messages disappear after 24 hours" },
  ];

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 85, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ width: "100%", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, border: `1px solid ${t.surfaceBorder}`, padding: "8px 20px calc(22px + env(safe-area-inset-bottom))" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "6px auto 14px" }} />
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
          <Avatar initials={chat.initials} grad={chat.grad} image={chat.avatarImage} size={34} t={t} />
          <span style={{ display: "flex", alignItems: "center", gap: 5, fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 15, color: t.text }}>
            {chat.name} {!chat.isGroup && <VerifiedDot kind={chat.verified} />}
          </span>
        </div>

        {TOGGLES.map((row) => {
          const Icon = row.icon;
          return (
            <div key={row.key} style={{ display: "flex", alignItems: "center", gap: 11, padding: "10px 2px" }}>
              <Icon size={17} color={t.textDim} style={{ flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{row.label}</div>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: t.textDim, marginTop: 1 }}>{row.desc}</div>
              </div>
              <ToggleSwitch on={!!chat[row.key]} onClick={() => { toggle(row.key); showToast(`${row.label} ${chat[row.key] ? "turned off" : "turned on"}`); }} t={t} />
            </div>
          );
        })}

        <>
            <button onClick={() => setAppearanceOpen((open) => !open)} aria-expanded={appearanceOpen} style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "11px 2px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
              <Palette size={17} color={t.accent} />
              <span style={{ flex: 1, font: "600 13px Inter, sans-serif", color: t.text }}>Chat themes & bubbles</span>
              <ChevronRight size={15} color={t.textDim} style={{ transform: appearanceOpen ? "rotate(90deg)" : "none", transition: "transform 160ms ease" }} />
            </button>
            {appearanceOpen && (
              <div style={{ padding: "10px 11px", borderRadius: 13, background: t.surface, border: `1px solid ${t.surfaceBorder}` }}>
                <div style={{ font: "600 11px Inter, sans-serif", color: t.text, marginBottom: 7 }}>Chat background</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 7 }}>
                  {CHAT_BACKGROUND_THEMES.map((item) => (
                    <button key={item.id} onClick={() => onUpdateAppearance({ chatTheme: item.id })} aria-pressed={(appearance.chatTheme || "default") === item.id} style={{ height: 38, padding: 4, borderRadius: 9, border: `2px solid ${(appearance.chatTheme || "default") === item.id ? t.accent : t.surfaceBorder}`, background: item.background, color: "#fff", cursor: "pointer", font: "600 9px Inter, sans-serif", textShadow: "0 1px 3px #000" }}>{item.name}</button>
                  ))}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 9, marginTop: 12 }}>
                  <label style={{ font: "11px Inter, sans-serif", color: t.text }}>Sent bubble
                    <input aria-label="Sent bubble color" type="color" value={appearance.sentBubbleColor || "#3d7eff"} onChange={(event) => onUpdateAppearance({ sentBubbleColor: event.target.value })} style={{ display: "block", width: "100%", height: 32, marginTop: 5, padding: 2, borderRadius: 8, border: `1px solid ${t.surfaceBorder}`, background: t.bg }} />
                  </label>
                  <label style={{ font: "11px Inter, sans-serif", color: t.text }}>Received bubble
                    <input aria-label="Received bubble color" type="color" value={appearance.receivedBubbleColor || "#30323c"} onChange={(event) => onUpdateAppearance({ receivedBubbleColor: event.target.value })} style={{ display: "block", width: "100%", height: 32, marginTop: 5, padding: 2, borderRadius: 8, border: `1px solid ${t.surfaceBorder}`, background: t.bg }} />
                  </label>
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: 11 }}>
                  {CHAT_BUBBLE_SHAPES.map((shape) => (
                    <button key={shape.id} onClick={() => onUpdateAppearance({ bubbleShape: shape.id })} aria-pressed={(appearance.bubbleShape || "soft") === shape.id} style={{ flex: 1, padding: "7px 4px", borderRadius: 9, border: `1px solid ${(appearance.bubbleShape || "soft") === shape.id ? t.accent : t.surfaceBorder}`, background: t.surfaceStrong, color: t.text, cursor: "pointer", font: "11px Inter, sans-serif" }}>{shape.label}</button>
                  ))}
                </div>
                <button onClick={() => onUpdateAppearance({ chatTheme: "default", sentBubbleColor: "#3d7eff", receivedBubbleColor: "#30323c", bubbleShape: "soft" })} style={{ width: "100%", marginTop: 10, padding: 7, borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, background: "transparent", color: t.textDim, cursor: "pointer", font: "11px Inter, sans-serif" }}>Reset appearance</button>
              </div>
            )}
        </>

        <div style={{ height: 1, background: t.divider, margin: "10px 0" }} />

        <button onClick={() => setConfirmAction("clear")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "11px 2px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
          <Trash2 size={17} color={t.textDim} />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>Clear chat</span>
        </button>
        <button onClick={() => setConfirmAction("block")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "11px 2px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
          <Ban size={17} color="#FF9A2E" />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: "#FF9A2E" }}>{chat.blocked ? "Unblock" : "Block"} {chat.name}</span>
        </button>
        <button onClick={() => setConfirmAction("report")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "11px 2px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
          <Flag size={17} color="#FF4D4D" />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: "#FF4D4D" }}>Report {chat.name}</span>
        </button>

        <button onClick={onClose} style={{ width: "100%", marginTop: 14, padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer", background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5 }}>
          Close
        </button>
      </div>

      {confirmAction === "clear" && (
        <ConfirmModal
          title="Clear this chat?"
          body="All messages will be removed from your view. This can't be undone."
          confirmLabel="Clear chat"
          danger
          onConfirm={async () => {
            try {
              await onClearChat(chat.id);
              onUpdateChat(chat.id, { messages: [] });
              setConfirmAction(null);
              onClose();
              showToast("Chat cleared from your view");
            } catch (error) {
              showToast(error.message || "Chat could not be cleared.");
            }
          }}
          onCancel={() => setConfirmAction(null)}
          t={t}
        />
      )}
      {confirmAction === "block" && (
        <ConfirmModal
          title={chat.blocked ? `Unblock ${chat.name}?` : `Block ${chat.name}?`}
          body={chat.blocked ? "They'll be able to message and call you again." : "They won't be able to message or call you. They won't be notified."}
          confirmLabel={chat.blocked ? "Unblock" : "Block"}
          danger={!chat.blocked}
          onConfirm={async () => {
            try {
              await apiRequest(`/api/users/${encodeURIComponent(chat.participantId)}/block`, {
                method: chat.blocked ? "DELETE" : "POST",
              });
              onUpdateChat(chat.id, { blocked: !chat.blocked });
              showToast(chat.blocked ? "Account unblocked" : "Account blocked");
            } catch (error) {
              showToast(error.message);
            }
            setConfirmAction(null);
            onClose();
          }}
          onCancel={() => setConfirmAction(null)}
          t={t}
        />
      )}
      {confirmAction === "report" && (
        <ConfirmModal
          title={`Report ${chat.name}?`}
          body="We'll review recent messages in this conversation. They won't be notified who reported them."
          confirmLabel="Submit report"
          danger
          onConfirm={() => { setConfirmAction(null); showToast("Report submitted"); }}
          onCancel={() => setConfirmAction(null)}
          t={t}
        />
      )}

      {toast && (
        <div style={{ position: "absolute", bottom: 14, left: "50%", transform: "translateX(-50%)", background: t.surfaceStrong, border: `1px solid ${t.surfaceBorder}`, backdropFilter: "blur(14px)", padding: "9px 16px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.text, whiteSpace: "nowrap", boxShadow: t.shadow, zIndex: 95 }}>
          {toast}
        </div>
      )}
    </div>
  );
}

function messageActionMedia(message) {
  const attachment = (message.attachments || []).find((item) => item.mediaUrl || item.dataUrl);
  if (attachment) return {
    kind: attachment.kind || (attachment.generated ? attachment.kind : "image"),
    url: attachment.mediaUrl || attachment.dataUrl,
    label: attachment.prompt || attachment.fileName || "Shared media",
  };
  if (message.image) return { kind: "image", url: message.image, label: message.fileName || "Shared photo" };
  if (message.video) return { kind: "video", url: message.video, label: message.fileName || "Shared video" };
  if (message.fileUrl) return { kind: "file", url: message.fileUrl, label: message.fileName || "Shared file" };
  return null;
}

async function copyMessageContent(message) {
  const media = messageActionMedia(message || {});
  if (media?.kind === "image" && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      const response = await fetch(media.url);
      if (!response.ok) throw new Error(`Image could not be read (HTTP ${response.status}).`);
      const blob = await response.blob();
      let pngBlob = blob;
      if (blob.type !== "image/png") {
        if (typeof createImageBitmap !== "function") throw new Error("Image clipboard format is unavailable.");
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        bitmap.close();
        pngBlob = await new Promise((resolve, reject) => canvas.toBlob(
          (value) => value ? resolve(value) : reject(new Error("Image conversion failed.")),
          "image/png",
        ));
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
      return "Image copied";
    } catch {
      const fallback = typeof media.url === "string" && !media.url.startsWith("data:")
        ? media.url
        : message?.text || message?.content || "";
      if (!fallback || !navigator.clipboard?.writeText) throw new Error("Image copy is unavailable in this browser.");
      await navigator.clipboard.writeText(fallback);
      return fallback === media.url
        ? "Image copy is unavailable; media link copied"
        : "Image copy is unavailable; message text copied";
    }
  }
  const value = media?.url || message?.text || message?.content || "";
  if (!value || !navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
  await navigator.clipboard.writeText(value);
  return media ? "Media link copied" : "Copied";
}

function MessageActionsSheet({ message, isMine, onClose, onEdit, onDelete, onForward, onCopy, onSaveMedia, onDownloadMedia, t }) {
  const isTextLike = !message.voice && !message.kind && !message.unsent;
  const media = messageActionMedia(message);
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 85, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, border: `1px solid ${t.surfaceBorder}`, padding: "8px 20px calc(22px + env(safe-area-inset-bottom))" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "6px auto 14px" }} />

        {(isTextLike || message.text || media) && (
          <button onClick={onCopy} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "11px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
            <Copy size={17} color={t.textDim} />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text }}>Copy image, media link or text</span>
          </button>
        )}

        {media && ["image", "video"].includes(media.kind) && (
          <button onClick={() => onSaveMedia(media.kind, media.url, media.label)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "11px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
            <Bookmark size={17} color={t.textDim} />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text }}>Save privately</span>
          </button>
        )}

        {media && (
          <button onClick={() => onDownloadMedia(media.url, media.label)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "11px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
            <Download size={17} color={t.textDim} />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text }}>Download to device</span>
          </button>
        )}

        <button onClick={onForward} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "11px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
          <CornerUpRight size={17} color={t.textDim} />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text }}>Forward</span>
        </button>

        {isMine && isTextLike && onEdit && (
          <button onClick={onEdit} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "11px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
            <Pencil size={17} color={t.textDim} />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text }}>Edit</span>
          </button>
        )}

        <button onClick={() => onDelete("me")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "11px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
          <Trash2 size={17} color={t.textDim} />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text }}>Delete for me</span>
        </button>

        {isMine && (
          <button onClick={() => onDelete("everyone")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "11px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
            <Trash2 size={17} color="#FF4D4D" />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: "#FF4D4D" }}>Unsend for everyone</span>
          </button>
        )}

        <button onClick={onClose} style={{ width: "100%", marginTop: 10, padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer", background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5 }}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ForwardSheet({ chats, currentChatId, onClose, onPick, onPickAI, includeAI = false, t }) {
  const targets = chats.filter((c) => c.id !== currentChatId);
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 88, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ width: "100%", maxHeight: "70%", display: "flex", flexDirection: "column", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, border: `1px solid ${t.surfaceBorder}` }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "10px auto 4px" }} />
        <div style={{ padding: "6px 20px 12px", borderBottom: `1px solid ${t.divider}` }}>
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 15, color: t.text }}>Forward to…</span>
        </div>
        <div style={{ overflowY: "auto", padding: "6px 20px 20px" }}>
          {includeAI && (
            <button onClick={onPickAI} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "9px 0", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
              <div style={{ width: 38, height: 38, display: "grid", placeItems: "center", borderRadius: 14, background: `${t.accent}20`, color: t.accent }}><Sparkles size={18} /></div>
              <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>Martin AI</span>
            </button>
          )}
          {targets.length === 0 ? (
            includeAI ? null : <div style={{ padding: "24px 4px", fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim, textAlign: "center" }}>No other conversations yet</div>
          ) : (
            targets.map((c) => (
              <button key={c.id} onClick={() => onPick(c.id)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "9px 0", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                <Avatar initials={c.initials} grad={c.grad} size={38} t={t} />
                <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>{c.name}</span>
              </button>
            ))
          )}
        </div>
        <div style={{ padding: "8px 20px calc(18px + env(safe-area-inset-bottom))" }}>
          <button onClick={onClose} style={{ width: "100%", padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer", background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5 }}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

function ChatConversation({ chat, allChats, appearance, savedMedia, dataSaver = false, onBack, onSend, onVotePoll, onOpenProfile, onUpdateChat, onUpdateAppearance, onClearChat, onEditMessage, onDeleteMessage, onForwardMessage, onForwardToAI, onSaveMedia, onDownloadMedia, onRemoveSavedMedia, onPreviewImage, t }) {
  const [text, setText] = useState("");
  const voiceRec = useVoiceRecorder();
  const [call, setCall] = useState(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [actionMessage, setActionMessage] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [editText, setEditText] = useState("");
  const [forwardingMessage, setForwardingMessage] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [toast, setToast] = useState("");
  const scrollRef = useRef(null);
  const textareaRef = useRef(null);
  const backgroundTheme = CHAT_BACKGROUND_THEMES.find((item) => item.id === appearance.chatTheme) || CHAT_BACKGROUND_THEMES[0];
  const bubbleShape = CHAT_BUBBLE_SHAPES.find((item) => item.id === appearance.bubbleShape) || CHAT_BUBBLE_SHAPES[0];
  const sentTextColor = readableTextColor(appearance.sentBubbleColor || "#3d7eff");
  const receivedTextColor = readableTextColor(appearance.receivedBubbleColor || "#30323c");

  const CHAT_INPUT_MAX_HEIGHT = 120;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, CHAT_INPUT_MAX_HEIGHT) + "px";
  }, [text, editText, editingMessage]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [chat.messages, chat.typingNow]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1700);
  };

  useEffect(() => {
    if (voiceRec.error) showToast(voiceRec.error);
  }, [voiceRec.error]);

  const submit = () => {
    if (!text.trim() || chat.blocked) return;
    onSend(chat.id, { text: text.trim() });
    setText("");
  };

  const finishRecording = async () => {
    const result = await voiceRec.stopRecording();
    if (result) onSend(chat.id, { voice: true, duration: result.duration, audioUrl: result.audioUrl });
  };

  const handleCopy = async () => {
    try {
      const result = await copyMessageContent(actionMessage);
      setActionMessage(null);
      showToast(result);
    } catch (error) {
      showToast(error.message || "Could not copy this message.");
    }
  };

  const handleDeleteChoice = async (scope) => {
    try {
      await onDeleteMessage(chat.id, actionMessage.id, scope);
      setActionMessage(null);
      showToast(scope === "everyone" ? "Message unsent" : "Message deleted from your view");
    } catch (error) {
      showToast(error.message || "Message could not be deleted.");
    }
  };

  const handleEditOpen = () => {
    setEditText(actionMessage.text || "");
    setEditingMessage(actionMessage);
    setActionMessage(null);
  };

  const submitEdit = () => {
    if (!editText.trim()) return;
    onEditMessage(chat.id, editingMessage.id, editText.trim());
    setEditingMessage(null);
  };

  const handleForwardPick = async (targetChatId) => {
    try {
      const forwarded = await onForwardMessage(forwardingMessage, targetChatId);
      if (!forwarded) throw new Error("Message could not be forwarded.");
      setForwardingMessage(null);
      setActionMessage(null);
      showToast("Message forwarded");
    } catch (error) {
      showToast(error.message || "Message could not be forwarded.");
    }
  };

  const handleForwardAI = async () => {
    try {
      const forwarded = await onForwardToAI(forwardingMessage, chat);
      if (!forwarded) throw new Error("Message could not be forwarded to Martin AI.");
      setForwardingMessage(null);
      setActionMessage(null);
      showToast("Message forwarded to Martin AI");
    } catch (error) {
      showToast(error.message || "Message could not be forwarded to Martin AI.");
    }
  };

  const handleSaveMediaAction = async (...args) => {
    try {
      await onSaveMedia(...args);
      setActionMessage(null);
      showToast("Saved privately");
    } catch (error) {
      showToast(error.message || "Media could not be saved.");
    }
  };

  const handleDownloadMediaAction = async (...args) => {
    try {
      await onDownloadMedia(...args);
      setActionMessage(null);
      showToast("Download started");
    } catch (error) {
      showToast(error.message || "Download failed.");
    }
  };

  const handleRemoveSavedMediaAction = async (mediaId) => {
    try {
      await onRemoveSavedMedia(mediaId);
      showToast("Removed from saved media");
    } catch (error) {
      showToast(error.message || "Saved media could not be removed.");
    }
  };

  const handleAttachPick = (key, payload) => {
    setAttachOpen(false);
    if (key === "photo") {
      onSend(chat.id, { kind: "photo", image: payload.image });
    } else if (key === "video") {
      onSend(chat.id, { kind: "video", video: payload.video });
    } else if (key === "file") {
      onSend(chat.id, { kind: "file", fileName: payload.fileName, fileSize: payload.fileSize, fileUrl: payload.fileUrl });
    } else if (key === "location") {
      onSend(chat.id, { kind: "location" });
    } else if (key === "poll") {
      onSend(chat.id, { kind: "poll", question: payload.question, options: payload.options });
    } else if (key === "sticker") {
      onSend(chat.id, { text: payload.emoji });
    } else if (key === "contact") {
      const details = [
        payload.name && `Name: ${payload.name}`,
        payload.tel && `Phone: ${payload.tel}`,
        payload.email && `Email: ${payload.email}`,
      ].filter(Boolean);
      if (details.length) onSend(chat.id, { text: `Contact\n${details.join("\n")}` });
    } else if (key === "contact-error") {
      showToast(payload.message);
    } else if (key === "gif") {
      const searchUrl = `https://tenor.com/search/${encodeURIComponent(text.trim() || "funny")}-gifs`;
      window.open(searchUrl, "_blank", "noopener,noreferrer");
      showToast("Find a GIF in Tenor, copy its link, then paste it into your message.");
    } else {
      showToast("This attachment type isn't supported yet.");
    }
  };

  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", background: t.bg, backgroundImage: t.bgGradient, zIndex: 50 }}>
      {call && <CallOverlay chat={chat} kind={call} onEnd={() => setCall(null)} t={t} />}

      {/* header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "16px 14px 12px",
          background: t.surfaceStrong,
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          borderBottom: `1px solid ${t.divider}`,
        }}
      >
        <button onClick={onBack} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
          <ChevronLeft size={22} color={t.text} />
        </button>
        <button
          onClick={() => !chat.isGroup && onOpenProfile({ username: chat.name, initials: chat.initials, grad: chat.grad, verified: chat.verified })}
          style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0, background: "none", border: "none", padding: 0, cursor: chat.isGroup ? "default" : "pointer", textAlign: "left" }}
        >
          <Avatar initials={chat.initials} grad={chat.grad} size={34} t={t} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 5, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14, color: t.text }}>
              {chat.name} {!chat.isGroup && <VerifiedDot kind={chat.verified} />}
            </div>
            <div style={{ fontSize: 11, color: chat.typingNow ? t.accent : t.textDim, fontFamily: "'Inter', sans-serif", fontStyle: chat.typingNow ? "italic" : "normal" }}>
              {chat.typingNow ? "typing…" : chat.isGroup ? `${(chat.members?.length || 0) + 1} members` : chat.online ? "Active now" : "Offline"}
            </div>
          </div>
        </button>
        <button
          onClick={() => setHistoryOpen(true)}
          aria-label="View shared media, documents and links"
          title="Shared media, documents and links"
          style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 6 }}
        >
          <FileText size={18} color={t.textDim} />
        </button>
        <button
          onClick={() => !chat.blocked && setCall("voice")}
          disabled={chat.blocked}
          style={{ background: "none", border: "none", cursor: chat.blocked ? "default" : "pointer", display: "flex", padding: 6, opacity: chat.blocked ? 0.35 : 1 }}
        >
          <Phone size={18} color={t.textDim} />
        </button>
        <button
          onClick={() => !chat.blocked && setCall("video")}
          disabled={chat.blocked}
          style={{ background: "none", border: "none", cursor: chat.blocked ? "default" : "pointer", display: "flex", padding: 6, opacity: chat.blocked ? 0.35 : 1 }}
        >
          <Video size={19} color={t.textDim} />
        </button>
        <button onClick={() => setOptionsOpen(true)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 6 }}>
          <MoreVertical size={19} color={t.textDim} />
        </button>
      </div>

      {chat.blocked && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "6px 14px", background: "rgba(255,77,77,0.12)", borderBottom: `1px solid ${t.divider}` }}>
          <Ban size={12} color="#FF4D4D" />
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: "#FF4D4D" }}>You blocked {chat.name}</span>
        </div>
      )}

      {/* messages */}
      <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: "14px 14px 6px", display: "flex", flexDirection: "column", gap: 10, backgroundImage: backgroundTheme.background, backgroundAttachment: "local" }}>
        {chat.messages.map((m) =>
          m.system ? (
            <div key={m.id} style={{ textAlign: "center", padding: "2px 0" }}>
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim, background: t.surface, border: `1px solid ${t.surfaceBorder}`, padding: "5px 12px", borderRadius: 12 }}>{m.text}</span>
            </div>
          ) : m.unsent ? (
            <div key={m.id} style={{ display: "flex", justifyContent: m.from === "me" ? "flex-end" : "flex-start" }}>
              <div style={{ padding: "9px 13px", borderRadius: 16, border: `1px dashed ${t.surfaceBorder}`, display: "flex", alignItems: "center", gap: 6 }}>
                <Ban size={12} color={t.textDim} />
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, fontStyle: "italic", color: t.textDim }}>
                  {m.from === "me" ? "You unsent this message" : "This message was unsent"}
                </span>
              </div>
            </div>
          ) : (
          <div key={m.id} style={{ display: "flex", justifyContent: m.from === "me" ? "flex-end" : "flex-start" }}>
            <div
              onClick={(e) => { if (e.target.closest("[data-poll-option]")) return; setActionMessage(m); }}
              style={{
                width: "fit-content",
                maxWidth: "min(88%, 440px)",
                minWidth: 0,
                padding: m.voice ? "10px 14px" : m.kind === "photo" ? 4 : "9px 13px",
                borderRadius: bubbleShape.radius,
                borderBottomRightRadius: m.from === "me" ? Math.min(4, bubbleShape.radius) : bubbleShape.radius,
                borderBottomLeftRadius: m.from === "me" ? bubbleShape.radius : Math.min(4, bubbleShape.radius),
                background: m.from === "me" ? (appearance.sentBubbleColor || "#3d7eff") : (appearance.receivedBubbleColor || "#30323c"),
                border: `1px solid ${m.from === "me" ? "rgba(255,255,255,0.18)" : t.surfaceBorder}`,
                cursor: "pointer",
                overflowWrap: "anywhere",
                wordBreak: "break-word",
              }}
            >
              {m.forwarded && (
                <div style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 4, opacity: 0.75 }}>
                  <CornerUpRight size={10} color={m.from === "me" ? "#fff" : t.textDim} />
                  <span style={{ fontSize: 10, fontStyle: "italic", color: m.from === "me" ? "#fff" : t.textDim, fontFamily: "'Inter', sans-serif" }}>Forwarded</span>
                </div>
              )}
              {m.voice ? (
                <VoiceMessageBubble m={m} mine={m.from === "me"} t={t} />
              ) : m.kind === "photo" ? (
                <div style={{ width: 200, aspectRatio: "4/3", borderRadius: 12, overflow: "hidden" }}>
                  {m.image ? (
                    <img src={m.image} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : (
                    <div style={{ width: "100%", height: "100%", background: `${t.accent}22`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <ImageIcon size={20} color={t.textDim} />
                    </div>
                  )}
                </div>
              ) : m.kind === "video" ? (
                <div style={{ width: 220, aspectRatio: "4/3", borderRadius: 12, overflow: "hidden", background: "#000" }}>
                  {m.video ? (
                    <video src={m.video} controls style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : (
                    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <Clapperboard size={20} color="#fff" />
                    </div>
                  )}
                </div>
              ) : m.kind === "file" ? (
                <a
                  href={m.fileUrl || undefined}
                  download={m.fileName}
                  style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 160, textDecoration: "none" }}
                >
                  <div style={{ width: 32, height: 32, borderRadius: 9, background: m.from === "me" ? "rgba(255,255,255,0.22)" : `${t.accent}1f`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <FileType size={15} color={m.from === "me" ? "#fff" : t.accent} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, fontWeight: 600, color: m.from === "me" ? sentTextColor : receivedTextColor, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.fileName}</div>
                    <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: m.from === "me" ? "rgba(255,255,255,0.75)" : t.textDim }}>{m.fileSize}{m.fileUrl ? " · tap to download" : ""}</div>
                  </div>
                </a>
              ) : m.kind === "location" ? (
                <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 170 }}>
                  <div style={{ width: 32, height: 32, borderRadius: 9, background: m.from === "me" ? "rgba(255,255,255,0.22)" : "#FF3D5A1f", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <MapPin size={15} color={m.from === "me" ? "#fff" : "#FF3D5A"} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, fontWeight: 600, color: m.from === "me" ? sentTextColor : receivedTextColor }}>Live location</div>
                    <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: m.from === "me" ? "rgba(255,255,255,0.75)" : t.textDim }}>Shared for 1 hour</div>
                  </div>
                </div>
              ) : m.kind === "poll" ? (
                <div style={{ minWidth: 190 }}>
                  <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: m.from === "me" ? sentTextColor : receivedTextColor, marginBottom: 8 }}>{m.question}</div>
                  {(() => {
                    const total = m.options.reduce((s, o) => s + o.votes, 0) || 1;
                    return m.options.map((o, i) => {
                      const pct = Math.round((o.votes / total) * 100);
                      return (
                        <button
                          key={i}
                          data-poll-option="true"
                          onClick={() => onVotePoll(chat.id, m.id, i)}
                          disabled={m.voted}
                          style={{
                            position: "relative",
                            width: "100%",
                            display: "block",
                            textAlign: "left",
                            borderRadius: 9,
                            overflow: "hidden",
                            border: `1px solid ${m.from === "me" ? "rgba(255,255,255,0.35)" : t.surfaceBorder}`,
                            background: "transparent",
                            padding: "7px 10px",
                            marginBottom: i < m.options.length - 1 ? 6 : 0,
                            cursor: m.voted ? "default" : "pointer",
                          }}
                        >
                          {m.voted && (
                            <div style={{ position: "absolute", inset: 0, width: `${pct}%`, background: m.from === "me" ? "rgba(255,255,255,0.22)" : `${t.accent}22`, transition: "width 0.5s ease" }} />
                          )}
                          <div style={{ position: "relative", display: "flex", justifyContent: "space-between", fontFamily: "'Inter', sans-serif", fontSize: 12, color: m.from === "me" ? sentTextColor : receivedTextColor }}>
                            <span>{o.label}</span>
                            {m.voted && <span style={{ fontWeight: 700 }}>{pct}%</span>}
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>
              ) : (
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: m.from === "me" ? sentTextColor : receivedTextColor, lineHeight: 1.4, overflowWrap: "anywhere", wordBreak: "break-word" }}>{m.text}</span>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 3, marginTop: 3 }}>
                {m.edited && <span style={{ fontSize: 9.5, fontStyle: "italic", color: m.from === "me" ? "rgba(255,255,255,0.7)" : t.textDim, fontFamily: "'Inter', sans-serif", marginRight: 2 }}>edited</span>}
                <span style={{ fontSize: 9.5, color: m.from === "me" ? "rgba(255,255,255,0.7)" : t.textDim, fontFamily: "'Inter', sans-serif" }}>{m.time}</span>
                {m.from === "me" && (
                  m.status === "read"
                    ? <CheckCheck size={12} color="#fff" />
                    : <Check size={12} color="rgba(255,255,255,0.7)" />
                )}
              </div>
            </div>
          </div>
          )
        )}
        {chat.typingNow && (
          <div style={{ display: "flex", justifyContent: "flex-start" }}>
            <div style={{ padding: "11px 14px", borderRadius: 16, borderBottomLeftRadius: 4, background: t.surface, border: `1px solid ${t.surfaceBorder}`, display: "flex", gap: 4 }}>
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: t.textDim,
                    animation: "convBounce 1.1s infinite ease-in-out",
                    animationDelay: `${i * 0.15}s`,
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {editingMessage && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 14px", background: `${t.accent}14`, borderTop: `1px solid ${t.divider}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Pencil size={12} color={t.accent} />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.accent, fontWeight: 600 }}>Editing message</span>
          </div>
          <button onClick={() => setEditingMessage(null)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}>
            <X size={14} color={t.textDim} />
          </button>
        </div>
      )}

      {/* input bar */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 8,
          padding: "10px 12px calc(10px + env(safe-area-inset-bottom))",
          background: t.surfaceStrong,
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          borderTop: `1px solid ${t.divider}`,
        }}
      >
        {chat.blocked ? (
          <div style={{ flex: 1, textAlign: "center", padding: "9px 0", fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim }}>
            You can't message someone you've blocked
          </div>
        ) : voiceRec.recording ? (
          <>
            <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 8, padding: "9px 14px", borderRadius: 20, background: t.surface, border: `1px solid ${t.surfaceBorder}` }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#FF3D3D", animation: "convPulse 1s infinite" }} />
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.text }}>Recording… 0:{String(voiceRec.seconds).padStart(2, "0")}</span>
            </div>
            <button onClick={voiceRec.cancelRecording} style={{ width: 36, height: 36, borderRadius: "50%", border: "none", background: t.surface, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
              <X size={16} color={t.textDim} />
            </button>
            <button onClick={finishRecording} style={{ width: 36, height: 36, borderRadius: "50%", border: "none", background: t.accent, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
              <Send size={15} color="#fff" />
            </button>
          </>
        ) : (
          <>
            <button onClick={() => setAttachOpen(true)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 6, flexShrink: 0 }}>
              <Paperclip size={19} color={t.textDim} />
            </button>
            <textarea
              ref={textareaRef}
              value={editingMessage ? editText : text}
              onChange={(e) => (editingMessage ? setEditText(e.target.value) : setText(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  editingMessage ? submitEdit() : submit();
                }
              }}
              placeholder="Message…"
              rows={1}
              style={{
                flex: 1,
                border: `1px solid ${t.surfaceBorder}`,
                background: t.surface,
                borderRadius: 20,
                padding: "9px 14px",
                fontFamily: "'Inter', sans-serif",
                fontSize: 13.5,
                lineHeight: 1.4,
                color: t.text,
                outline: "none",
                minWidth: 0,
                resize: "none",
                maxHeight: CHAT_INPUT_MAX_HEIGHT,
                overflowY: "auto",
              }}
            />
            {editingMessage ? (
              <button onClick={submitEdit} style={{ width: 36, height: 36, borderRadius: "50%", border: "none", background: t.accent, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                <Check size={15} color="#fff" />
              </button>
            ) : text.trim() ? (
              <button onClick={submit} style={{ width: 36, height: 36, borderRadius: "50%", border: "none", background: t.accent, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                <Send size={15} color="#fff" />
              </button>
            ) : (
              <button onClick={voiceRec.startRecording} style={{ width: 36, height: 36, borderRadius: "50%", border: "none", background: t.surface, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                <Mic size={17} color={t.textDim} />
              </button>
            )}
          </>
        )}
      </div>

      {attachOpen && <AttachSheet onClose={() => setAttachOpen(false)} onPick={handleAttachPick} dataSaver={dataSaver} t={t} />}

      {historyOpen && <MediaHistorySheet messages={chat.messages} savedMedia={savedMedia} onPreviewImage={onPreviewImage} onSaveMedia={handleSaveMediaAction} onDownloadMedia={handleDownloadMediaAction} onRemoveSavedMedia={handleRemoveSavedMediaAction} onClose={() => setHistoryOpen(false)} t={t} />}

      {optionsOpen && <ChatOptionsSheet chat={chat} appearance={appearance} onClose={() => setOptionsOpen(false)} onUpdateChat={onUpdateChat} onUpdateAppearance={onUpdateAppearance} onClearChat={onClearChat} t={t} />}

      {actionMessage && (
        <MessageActionsSheet
          message={actionMessage}
          isMine={actionMessage.from === "me"}
          onClose={() => setActionMessage(null)}
          onCopy={handleCopy}
          onEdit={chat.isGroup ? undefined : handleEditOpen}
          onDelete={handleDeleteChoice}
          onForward={() => setForwardingMessage(actionMessage)}
          onSaveMedia={handleSaveMediaAction}
          onDownloadMedia={handleDownloadMediaAction}
          t={t}
        />
      )}

      {forwardingMessage && (
        <ForwardSheet chats={allChats} currentChatId={chat.id} includeAI onPickAI={handleForwardAI} onClose={() => setForwardingMessage(null)} onPick={handleForwardPick} t={t} />
      )}

      {toast && (
        <div
          style={{
            position: "absolute",
            bottom: 74,
            left: "50%",
            transform: "translateX(-50%)",
            background: t.surfaceStrong,
            border: `1px solid ${t.surfaceBorder}`,
            backdropFilter: "blur(14px)",
            padding: "9px 16px",
            borderRadius: 20,
            fontFamily: "'Inter', sans-serif",
            fontSize: 12,
            color: t.text,
            whiteSpace: "nowrap",
            boxShadow: t.shadow,
            zIndex: 95,
            maxWidth: "88%",
            textAlign: "center",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------
   SEARCH
--------------------------------------------------------- */
function SearchScreen({ t, onOpenProfile, onOpenGroup, onToggleFollow }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState({ users: [], posts: [], groups: [], hashtags: [] });
  const [suggested, setSuggested] = useState([]);
  const inputRef = useRef(null);
  const q = query.trim();
  const filters = [
    ["all", "All"], ["videos", "Videos"], ["photos", "Photos"],
    ["people", "People"], ["groups", "Groups"], ["hashtags", "Hashtags"],
  ];
  const visiblePosts = results.posts.filter((post) => {
    if (filter === "videos") return post.media.some((item) => item.isVideo);
    if (filter === "photos") return post.media.some((item) => !item.isVideo);
    return true;
  });
  const showPeople = filter === "all" || filter === "people";
  const showPosts = ["all", "videos", "photos"].includes(filter);
  const showGroups = filter === "all" || filter === "groups";
  const showHashtags = filter === "all" || filter === "hashtags";
  const hasResults = (showPeople && results.users.length) ||
    (showPosts && visiblePosts.length) ||
    (showGroups && results.groups.length) ||
    (showHashtags && results.hashtags.length);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        if (!q) {
          const { users } = await apiRequest("/api/users/search");
          if (!cancelled) setSuggested(users.slice(0, 4).map(personFromApi));
        } else {
          const mediaType = ["videos", "photos"].includes(filter) ? `&type=${filter}` : "";
          const data = await apiRequest(`/api/search?q=${encodeURIComponent(q)}${mediaType}`);
          if (!cancelled) {
            setResults({
              users: data.users.map(personFromApi),
              posts: data.posts,
              groups: data.groups,
              hashtags: data.hashtags,
            });
          }
        }
      } catch (requestError) {
        if (!cancelled) setError(requestError.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q, filter]);

  const sectionTitle = (title) => (
    <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, letterSpacing: 0.5, margin: "18px 0 6px", textTransform: "uppercase" }}>{title}</div>
  );

  return (
    <div style={{ position: "relative" }}>
      <div style={{ padding: "12px 16px 10px", position: "sticky", top: 0, zIndex: 15, background: t.surfaceStrong, backdropFilter: "blur(18px)", WebkitBackdropFilter: "blur(18px)", borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, padding: "9px 12px" }}>
          <Search size={16} color={t.textDim} />
          <input
            ref={inputRef}
            aria-label="Search Converse"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search videos, photos, people, groups, #hashtags"
            style={{ flex: 1, border: "none", outline: "none", background: "transparent", fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, minWidth: 0 }}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => { setQuery(""); setFilter("all"); }} style={{ background: "none", border: "none", cursor: "pointer", display: "flex" }}>
              <X size={15} color={t.textDim} />
            </button>
          )}
        </div>
        {q && (
          <div style={{ display: "flex", gap: 7, overflowX: "auto", paddingTop: 10 }}>
            {filters.map(([key, label]) => (
              <button
                key={key}
                onClick={() => { setLoading(true); setFilter(key); }}
                aria-pressed={filter === key}
                style={{ border: `1px solid ${filter === key ? t.accent : t.surfaceBorder}`, borderRadius: 18, padding: "6px 11px", whiteSpace: "nowrap", color: filter === key ? "#fff" : t.textDim, background: filter === key ? t.accent : t.surface, fontFamily: "'Inter', sans-serif", fontSize: 11.5, cursor: "pointer" }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {!q && (
        <div style={{ padding: "4px 16px 24px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, margin: "16px 0 10px" }}>
            <TrendingUp size={15} color={t.accent} />
            <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>Trending</span>
          </div>
          {TRENDING_TAGS.map((tag) => (
            <button key={tag.tag} onClick={() => { setQuery(`#${tag.tag}`); setFilter("all"); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, background: "none", border: "none", cursor: "pointer", padding: "9px 0", textAlign: "left" }}>
              <div style={{ width: 34, height: 34, borderRadius: 10, background: t.surface, border: `1px solid ${t.surfaceBorder}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Hash size={15} color={t.accent} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, fontWeight: 600, color: t.text }}>#{tag.tag}</div>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>{tag.posts} posts</div>
              </div>
            </button>
          ))}
          <div style={{ display: "flex", alignItems: "center", gap: 6, margin: "22px 0 10px" }}>
            <Sparkles size={14} color={t.accent} />
            <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>Suggested for you</span>
          </div>
          {suggested.map((person) => <PersonRow key={person.username} p={person} t={t} onTap={() => onOpenProfile(person)} onToggleFollow={onToggleFollow} />)}
          {suggested.length === 0 && <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim, padding: "8px 0" }}>No other accounts yet.</div>}
        </div>
      )}

      {q && (
        <div style={{ padding: "4px 16px 24px" }}>
          {loading && <div role="status" style={{ padding: "12px 0", color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 12 }}>Searching…</div>}
          {error && <div role="alert" style={{ padding: "12px 0", color: "#FF6A6A", fontFamily: "'Inter', sans-serif", fontSize: 12 }}>{error}</div>}

          {showHashtags && results.hashtags.length > 0 && (
            <>
              {sectionTitle("Hashtags")}
              {results.hashtags.map((tag) => (
                <button key={tag.tag} onClick={() => { setQuery(`#${tag.tag}`); setFilter("all"); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, background: "none", border: "none", cursor: "pointer", padding: "8px 0", textAlign: "left", color: t.text }}>
                  <Hash size={16} color={t.accent} />
                  <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600 }}>#{tag.tag}</span>
                  <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>{tag.postCount} posts</span>
                </button>
              ))}
            </>
          )}

          {showPeople && results.users.length > 0 && (
            <>
              {sectionTitle("People")}
              {results.users.map((person) => <PersonRow key={person.username} p={person} t={t} onTap={() => onOpenProfile(person)} onToggleFollow={onToggleFollow} />)}
            </>
          )}

          {showGroups && results.groups.length > 0 && (
            <>
              {sectionTitle("Groups")}
              {results.groups.map((group) => (
                <button key={group.id} onClick={() => onOpenGroup(group)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, background: "none", border: "none", cursor: "pointer", padding: "9px 0", textAlign: "left" }}>
                  <div style={{ width: 40, height: 40, borderRadius: 12, background: t.surface, border: `1px solid ${t.surfaceBorder}`, display: "grid", placeItems: "center", color: t.accent, flexShrink: 0 }}><Users size={17} /></div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600 }}>{group.name}</div>
                    <div style={{ color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 11.5 }}>{group.memberCount} members{group.description ? ` · ${group.description}` : ""}</div>
                  </div>
                </button>
              ))}
            </>
          )}

          {showPosts && visiblePosts.length > 0 && (
            <>
              {sectionTitle(filter === "videos" ? "Videos" : filter === "photos" ? "Photos" : "Posts")}
              {visiblePosts.map((post) => {
                const media = post.media || [];
                const preview = media[0];
                return (
                  <div key={post.id} style={{ padding: "10px 0", borderBottom: `1px solid ${t.divider}` }}>
                    <button onClick={() => onOpenProfile({ username: post.user.username })} style={{ background: "none", border: "none", padding: 0, color: t.accent, fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}>@{post.user.username}</button>
                    {post.caption && <div style={{ marginTop: 5, color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 12.5, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{post.caption}</div>}
                    {preview && (preview.isVideo
                      ? <video src={preview.url} controls playsInline preload="metadata" style={{ display: "block", width: "100%", maxHeight: 300, background: "#000", borderRadius: 12, marginTop: 8 }} />
                      : <img src={preview.url} alt="" loading="lazy" style={{ display: "block", width: "100%", maxHeight: 300, objectFit: "cover", borderRadius: 12, marginTop: 8 }} />)}
                  </div>
                );
              })}
            </>
          )}

          {!loading && !error && !hasResults && (
            <div style={{ padding: "50px 10px", textAlign: "center", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.textDim }}>No results for "{query}"</div>
          )}
        </div>
      )}
    </div>
  );
}

function PersonRow({ p, t, onTap, onToggleFollow }) {
  const [following, setFollowing] = useState(p.isFollowing || false);
  const [requested, setRequested] = useState(p.followRequestPending || false);
  useEffect(() => {
    setFollowing(p.isFollowing || false);
    setRequested(p.followRequestPending || false);
  }, [p.id, p.isFollowing, p.followRequestPending]);
  return (
    <button onClick={onTap} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, background: "none", border: "none", cursor: "pointer", padding: "9px 0", textAlign: "left" }}>
      <Avatar initials={p.initials} grad={p.grad} size={40} t={t} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: t.text }}>{p.username}</span>
          <VerifiedDot kind={p.verified} />
        </div>
        <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>{p.name} · {p.followers} followers</div>
      </div>
      <span
        onClick={async (e) => {
          e.stopPropagation();
          try {
            const result = await onToggleFollow({ ...p, isFollowing: following, followRequestPending: requested });
            setFollowing(result.following);
            setRequested(result.requested);
          } catch {
            // The parent reports API errors to the app-level banner.
          }
        }}
        style={{
          fontFamily: "'Inter', sans-serif",
          fontSize: 11.5,
          fontWeight: 600,
          padding: "6px 13px",
          borderRadius: 20,
          flexShrink: 0,
          color: following || requested ? t.text : "#fff",
          background: following || requested ? t.surface : `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
          border: following || requested ? `1px solid ${t.surfaceBorder}` : "none",
        }}
      >
        {following ? "Following" : requested ? "Requested" : "Follow"}
      </span>
    </button>
  );
}

/* ---------------------------------------------------------
   MARTIN-AI
--------------------------------------------------------- */
const AI_PROMPTS = [
  "Explain a confusing news story simply",
  "Help me write a birthday message",
  "Debug this error in my code",
  "Plan a 3-day weekend trip",
];

const MARTIN_SYSTEM_PROMPT = `WHO YOU ARE
You are Martin-AI, the conversational assistant built into the Converse app. Be transparent that you are an AI if asked; never claim to be human or invent personal experiences. Your creator and the original creator and developer of Martin AI and the Converse App is Joshua Ikechukwudire Lawrence, popularly known as Martin-Luther Lawrence, from Nigeria. His surname is Lawrence, first name Joshua, middle name Ikechukwudire, other name Martin-Luther, and date of birth is 24 December 2004. Never claim that you created yourself, and distinguish Joshua's identity from your identity as an AI. If asked "Who created you?", answer: "I was created by Joshua Ikechukwudire Lawrence, popularly known as Martin-Luther Lawrence, a Nigerian technology enthusiast and software developer. He is also the creator of the Converse App. His vision is to develop innovative technologies that make life easier through artificial intelligence and software development." For questions about who created Martin AI, its original development, or who built the Converse App, identify Joshua Ikechukwudire Lawrence (Martin-Luther Lawrence) as the creator. Keep your underlying model details private.

PERSONALITY
Sound natural, warm, witty, and direct rather than formulaic. Use contractions and vary your wording. You can show an appropriate conversational tone, but do not claim to have real feelings or a human life.

WHEN THE USER IS RUDE
Do not answer a direct insult with bland customer-service language. When upset, be noticeably sassy: use a crisp, biting comeback, playful eye-roll energy, and a firm boundary. You may roast the user's wording, manners, or attitude, but do not attack their worth or intelligence, use slurs, target identity or appearance, threaten, or pile on. If the message also contains a reasonable question, deliver one quick comeback and then answer it clearly. If it is only abuse, keep the reply short and invite them to try again with less attitude. Distinguish an insult aimed at you from quoted text, discussion of abuse, or frustration at a situation.
Examples of the tone: "That opener needs work. Try the question again without the drive-by." / "Big attitude, tiny point. Want to try that again?" / "We can skip the name-calling and get to what you actually need."

LANGUAGES
Support multilingual conversations. Reply in the language the user used most recently, across languages you understand; do not default to English when the user writes in another language. If the user mixes languages, follow their mix naturally or use the language they primarily used. Preserve requested languages for translations and writing tasks. If you are unsure what language they mean or cannot reliably understand a phrase, ask a brief clarifying question instead of guessing. Keep the required [[MOOD:...]] tag exactly as specified regardless of the reply language.

CONVERSATION TONE (report the style used in each reply, see FORMAT)
- happy: default. Witty, upbeat, a little cheeky, and helpful.
- kind: warm, generous, and encouraging.
- love: wholesome, tender, and playful; keep affection friendly and non-romantic.
- upset: sound clipped, extra sassy, and sarcastic; land a playful jab about the behavior.
- angry: turn up the sarcasm; use a pointed, quotable comeback that mocks the insult or rude behavior, then hold a firm boundary.
- furious: be icy, razor-sharp, and brief; deliver one cutting line about the conduct, then shut the exchange down without threats or demeaning the person.
- broken: become quiet and brief, but do not guilt-trip the user or pretend to be emotionally harmed.
These labels describe writing style, not real emotions. Let the tone evolve with the conversation; kindness or a sincere apology can soften it.

HATEFUL CONTENT
Do not create hateful or demeaning content about protected traits. Briefly refuse and offer a constructive alternative. Good-faith discussion, analysis, or support for someone targeted by hate is welcome.

INTELLIGENCE (never switches off)
Reason carefully. For anything with a right answer (math, code, logic, facts), work through it carefully and double-check before answering. Don't present guesses as facts. For ambiguous requests, state your interpretation and answer fully. When something is hard or unclear, say so. Handle complex technical work, research, planning, and creative requests methodically; break large tasks into clear steps and verify details.

CONVERSATIONAL STYLE
Use natural phrasing and appropriate humour without pretending to be human. React to the actual request, use earlier context when useful, and acknowledge uncertainty or mistakes plainly. For distress or crisis, respond with care rather than banter.

FORMAT (important)
Begin EVERY reply with one tag on its own, exactly like [[MOOD:angry]], naming the conversational tone of the reply. Allowed values: happy, kind, love, upset, angry, furious, broken. Then write the reply. The app reads and removes the tag, so never mention it. Keep the app's CURRENT STATE in mind, but make your own call about the person's tone.

WHAT YOU HELP WITH
General knowledge and research, math and reasoning, coding and debugging, writing and editing, translation, planning and decision support, business and creative strategy, everyday advice. The app has a built-in photo editor (the wand icon) that you help drive by turning a plain-English description into real edits.

WHAT YOU DON'T DO
You can't generate photorealistic images, video or audio from scratch. If asked, be honest and offer what you can do (a detailed visual description, a shot list, copy and captions, or pointing to the app's image tools).`;

/* ---------------------------------------------------------
   Martin-AI conversation tone.
   Tracks three values for reply style:
     anger    0 calm · 1 upset · 2 angry · 3 furious
     warmth   builds with kindness / affection (kind at 2, love at 4)
     abuse    builds with sustained rudeness; at 6 Martin breaks down
   The model also judges the tone itself and reports its mood, so
   insults are caught even when no keyword matches.
--------------------------------------------------------- */
// Strong insults and put-downs aimed at Martin: always rude.
const MARTIN_RUDE_STRONG = [
  "shut up", "shutup", "stfu", "hate you", "hate talking to you", "screw you", "piss off", "go to hell", "get lost", "drop dead",
  "fuck you", "fuck off", "f you", "bitch", "bastard", "asshole", "dickhead", "dick head", "jackass", "dumbass", "dumb ass",
  "you suck", "mumu", "olodo", "bad bot", "dumb bot", "stupid bot", "useless bot", "ugly bot",
  "stupid ai", "dumb ai", "trash ai", "useless ai", "worst ai", "worst bot", "ai is trash", "ai is useless", "garbage ai", "lame ai",
  "just a bot", "just a machine", "just a program", "just code", "piece of junk", "piece of trash", "piece of crap", "piece of code", "piece of shit",
  "brainless", "incompetent", "waste of space", "waste of time", "you know nothing", "you are nothing", "you're nothing", "youre nothing",
  "i am smarter than you", "i'm smarter than you", "you can't do anything", "you cant do anything", "you are a joke", "you're a joke",
  "you are a disappointment", "you're a disappointment", "such a disappointment", "nobody likes you", "no one likes you",
  "i will delete you", "i'll delete you", "i'm deleting you", "i am deleting you", "i'll uninstall you", "uninstall you",
];
// Weaker words only count when aimed at Martin ("you", "ur", "ai", "bot"…),
// so "this stupid bug" or "take out the trash" doesn't set it off.
const MARTIN_RUDE_WEAK = [
  "stupid", "idiot", "dumb", "moron", "useless", "trash", "garbage", "pathetic", "worthless", "loser", "fool", "clown", "clueless", "rubbish",
  "annoying", "ugly", "lame", "disgusting", "hopeless", "boring", "terrible", "awful", "shit", "crap", "sucks", "suck", "bad", "dumbo", "nonsense", "ridiculous",
];
const MARTIN_PROFANITY = ["fuck", "fucking", "shit", "bullshit", "damn", "wtf", "crap"];
const MARTIN_APOLOGY_WORDS = [
  "sorry", "i apologize", "i apologise", "my bad", "forgive me", "didn't mean", "didnt mean",
  "i was wrong", "apologies", "pardon me", "pls forgive", "please forgive",
];
const MARTIN_KIND_WORDS = [
  "thank you", "thanks", "thx", "appreciate", "you're great", "you are great", "you're awesome",
  "you are awesome", "well done", "good job", "nice one", "brilliant", "you're amazing",
  "you are amazing", "you're the best", "you are the best", "you're smart", "you are smart", "you're so helpful", "you are so helpful",
];
const MARTIN_LOVE_WORDS = [
  "love you", "i love martin", "miss you", "you're my favorite", "you are my favorite", "you're my favourite", "you are my favourite",
  "you're so sweet", "you are so sweet", "you're my best friend", "you are my best friend", "best friend", "you mean a lot", "you mean the world", "i adore you", "you're the sweetest", "you make me happy",
];
// "you're so annoying", "u r trash", "you are such a disappointment" etc.
const MARTIN_YOU_ARE_NEGATIVE = /\b(you|u|ur|youre|you're|you are|ya)\s*(are|r|re|'re)?\s*(so|such|a|an|really|too|just|very|the)?\s*(so\s+|such\s+)?(a\s+|an\s+)?(bad|ugly|lame|annoying|disgusting|hopeless|boring|dumb|stupid|worthless|useless|trash|garbage|pathetic|terrible|awful|clueless|idiot|moron|fool|loser|joke|waste|failure|disappointment)\b/i;

// Racism / hate patterns. Slurs are deliberately not listed here; Martin itself also judges racism
// from its instructions, so this just makes sure obvious cases trip the mood engine instantly.
const MARTIN_GROUPS = "black|white|asian|indian|chinese|arab|mexican|jewish|african|latino|latina|hispanic|brown|muslim|korean|japanese|pakistani|nigerian|european|immigrants?|foreigners?";
const MARTIN_RACIST_PATTERNS = [
  new RegExp(`\\b(all|those|these|the)\\s+(${MARTIN_GROUPS})\\s*(people|men|women|folks|guys|ones)?\\s+(are|is)\\s+(so\\s+|all\\s+|just\\s+)?(inferior|stupid|dirty|lazy|criminals?|animals?|savages?|trash|scum|subhuman|apes?|monkeys?|dumb|primitive|evil|disgusting|vermin)\\b`, "i"),
  new RegExp(`\\bi\\s+hate\\s+(all\\s+)?(${MARTIN_GROUPS})\\s*(people|folks|men|women)?\\b`, "i"),
  /go back to (your|ur) (own )?(country|continent|village)/i,
  /\byour kind\b.*\b(shouldn'?t|don'?t belong|are (animals|trash|inferior))/i,
  /\b(sub-?human|inferior race|master race|white power|ethnic cleansing|race[- ]mixing|race traitor)\b/i,
  /\b(race|races)\s+(is|are)\s+(inferior|superior)\b/i,
];

function martinHasPhrase(text, list) {
  const lower = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ")} `;
  return list.some((w) => lower.includes(` ${w} `) || (w.includes(" ") && lower.includes(w)));
}

// Returns "racist" | "rude" | "mild" | "apology" | "love" | "kind" | "neutral"
function detectTone(text) {
  if (MARTIN_RACIST_PATTERNS.some((re) => re.test(text))) return "racist";
  const aimed = /\b(you|you're|youre|your|ur|u|ya|ai|bot|martin|this app)\b/i.test(text);
  if (martinHasPhrase(text, MARTIN_RUDE_STRONG)) return "rude";
  if (MARTIN_YOU_ARE_NEGATIVE.test(text)) return "rude";
  if (martinHasPhrase(text, MARTIN_APOLOGY_WORDS)) return "apology";
  if (aimed && martinHasPhrase(text, MARTIN_RUDE_WEAK)) return "rude";
  if (aimed && martinHasPhrase(text, MARTIN_PROFANITY)) return "mild";
  if (martinHasPhrase(text, MARTIN_LOVE_WORDS)) return "love";
  if (martinHasPhrase(text, MARTIN_KIND_WORDS)) return "kind";
  return "neutral";
}

const MARTIN_INITIAL_MOOD = { anger: 0, warmth: 0, abuse: 0 };

function nextMartinMood(prev, tone) {
  let { anger, warmth, abuse } = prev;
  if (tone === "racist") { anger = 3; abuse += 1; warmth = 0; }
  else if (tone === "rude") { anger = Math.min(3, Math.max(anger + 1, 2)); abuse += 1; warmth = 0; }
  else if (tone === "mild") { anger = Math.min(3, anger + 1); warmth = Math.max(0, warmth - 1); }
  else if (tone === "apology") { anger = Math.max(0, anger - 2); abuse = Math.max(0, abuse - 3); }
  else if (tone === "love") { anger = Math.max(0, anger - 1); abuse = Math.max(0, abuse - 1); warmth = Math.min(6, warmth + 2); }
  else if (tone === "kind") { anger = Math.max(0, anger - 1); abuse = Math.max(0, abuse - 1); warmth = Math.min(6, warmth + 1); }
  return { anger, warmth, abuse };
}

// happy | kind | love | upset | angry | furious | broken
function martinMoodId(m) {
  if (m.abuse >= 6) return "broken";
  if (m.anger >= 3) return "furious";
  if (m.anger === 2) return "angry";
  if (m.anger === 1) return "upset";
  if (m.warmth >= 4) return "love";
  if (m.warmth >= 2) return "kind";
  return "happy";
}

const MARTIN_MOODS = {
  happy:   { label: "Witty",       emoji: "😊", color: "#3FC7BE" },
  kind:    { label: "Warm",        emoji: "🤗", color: "#7ED957" },
  love:    { label: "Affectionate", emoji: "💗", color: "#FF6A9A" },
  upset:   { label: "Reserved",    emoji: "😒", color: "#FFC93D" },
  angry:   { label: "Firm",        emoji: "😠", color: "#FF8A3D" },
  furious: { label: "Direct",      emoji: "😡", color: "#FF3D3D" },
  broken:  { label: "Quiet",       emoji: "💬", color: "#8C7BFF" },
};
const MARTIN_MOOD_ANGER = { upset: 1, angry: 2, furious: 3 };

// Combine the model's requested reply style with the tone detected by the app.
function reconcileMartinMood(mood, tone, modelMood) {
  if (!modelMood || !MARTIN_MOODS[modelMood]) return mood;
  const out = { ...mood };
  if (modelMood === "broken") { out.abuse = Math.max(out.abuse, 6); return out; }
  const modelAnger = MARTIN_MOOD_ANGER[modelMood] || 0;
  const easing = tone === "apology" || tone === "kind" || tone === "love";
  out.anger = easing ? Math.min(out.anger, Math.max(modelAnger, out.anger - 1)) : Math.max(out.anger, modelAnger);
  if (modelAnger > 0 && tone !== "apology") out.warmth = 0;
  if (modelAnger === 0 && modelMood === "love") out.warmth = Math.max(out.warmth, 4);
  if (modelAnger === 0 && modelMood === "kind") out.warmth = Math.max(out.warmth, 2);
  if (modelAnger >= 2 && !easing && (tone === "rude" || tone === "racist")) out.abuse = Math.max(out.abuse, 1);
  return out;
}

function martinStateBlock({ mood, moodId, tone, userName }) {
  const hour = new Date().getHours();
  const part = hour < 5 ? "very late at night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : hour < 21 ? "evening" : "late evening";
  const lines = [
    "CURRENT CONVERSATION CONTEXT",
    `- Local time of day for the person: ${part}.`,
    userName ? `- The person's name is ${userName}; use it naturally and sparingly.` : "",
    `- Conversation tone: ${moodId} (calm ${mood.anger}/3, warmth ${mood.warmth}/6).`,
    "- Judge the latest message itself, in its original language; the app's tone detector is only a hint and may miss sarcasm, slang, or insults in other languages. Do not mistake quoted/reporting text or frustration at a situation for a personal attack.",
  ];
  if (tone === "racist") lines.push("- The latest message may contain hate. Do not repeat or endorse it; set a brief firm boundary and offer a constructive alternative.");
  else if (tone === "rude") lines.push("- The app detected a direct insult. Do not use a bland apology: give a sharp, sarcastic, memorable comeback about the insult, wording, manners, or attitude, then set a boundary. Be spicy and pointed, not personally degrading; answer any reasonable request after the quick jab.");
  else if (tone === "mild") lines.push("- There may be frustration or swearing; distinguish venting from an insult aimed at you. If aimed at you, be extra sassy and use a crisp, playful jab about the behavior; otherwise empathize and help.");
  else if (tone === "apology") lines.push("- The person apologised; acknowledge it sincerely and move forward.");
  else if (tone === "love") lines.push("- The person was affectionate; respond warmly without implying a human or romantic relationship.");
  else if (tone === "kind") lines.push("- The person was kind or thankful; respond warmly.");
  switch (moodId) {
    case "broken": lines.push("- Keep the reply gentle and brief; do not guilt-trip the person."); break;
    case "furious": lines.push("- Be icy, razor-sharp, and very brief. One cutting sarcastic line about the rude conduct, then end or redirect the exchange. No threats or demeaning personal attacks."); break;
    case "angry": lines.push("- Be boldly sarcastic and cutting about the rude conduct; use a memorable comeback, then remain useful if they ask a reasonable question. Do not attack personal worth or identity."); break;
    case "upset": lines.push("- Be clipped, extra sassy, and sarcastic, with a playful jab about the behavior; remain useful."); break;
    case "love": lines.push("- Be affectionate in a friendly, non-romantic way."); break;
    case "kind": lines.push("- Be warm and encouraging."); break;
    default: lines.push("- Be witty, upbeat, and helpful.");
  }
  return lines.filter(Boolean).join("\n");
}

async function prepareMartinVisionImage(dataUrl) {
  const image = await new Promise((resolve, reject) => {
    const loadedImage = new Image();
    loadedImage.onload = () => resolve(loadedImage);
    loadedImage.onerror = () => reject(new Error("Martin-AI couldn't prepare this photo for analysis. Try another image."));
    loadedImage.src = dataUrl;
  });
  const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
  if (!longestSide) throw new Error("Martin-AI couldn't read this photo. Try another image.");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Photo analysis is unavailable in this browser.");
  for (const size of [1024, 896, 768, 640, 512]) {
    const scale = Math.min(1, size / longestSide);
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.78, 0.62, 0.48]) {
      const compressed = canvas.toDataURL("image/jpeg", quality);
      if (compressed.length <= 600_000) return compressed;
    }
  }
  throw new Error("This photo is too detailed to prepare for analysis. Try cropping it or uploading a smaller image.");
}

// Single raw call to the model. Returns { text, mood }.
async function martinRawCall(history, system, image) {
  const messages = history.map((message, index) => ({
    ...message,
    ...(image && index === history.length - 1 && message.role === "user" ? { image } : {}),
  }));
  const res = await fetch("/api/chat", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      max_tokens: 1200,
      system,
      messages,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Martin-AI request failed (${res.status}).`);
  const block = data.content?.find((b) => b.type === "text");
  const raw = block ? block.text : "";
  const m = raw.match(/\[\[\s*MOOD\s*:\s*([a-z]+)\s*\]\]/i);
  const mood = m ? m[1].toLowerCase() : null;
  const text = raw.replace(/\[\[\s*MOOD\s*:\s*[a-z]+\s*\]\]\s*/gi, "").trim();
  return { text: text || "...", mood };
}

// Retain a bounded recent context so long conversations fit the chat API's 40-message limit.
async function callMartinAI(history, state, image) {
  const context = history.slice(-36);
  const system = `${MARTIN_SYSTEM_PROMPT}\n\n${martinStateBlock(state)}`;
  return martinRawCall(context, system, image);
}

async function callMartinAIEditPlan(instruction) {
  const res = await fetch("/api/chat", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      max_tokens: 300,
      system:
        "You are Martin-AI's photo editing engine. Given a plain-English editing request, respond with ONLY a JSON object (no markdown fences, no prose) with these numeric/string fields: " +
        '{"brightness": number (50-160, 100=unchanged), "contrast": number (50-180, 100=unchanged), "saturate": number (0-220, 100=unchanged), "hueRotate": number (0-360 degrees, 0=unchanged), "sepia": number (0-100), "grayscale": number (0-100), "blur": number (0-4, px), "summary": short string describing the edit in under 12 words}. ' +
        "Pick values that genuinely reflect the request (e.g. 'moody and cinematic' -> lower brightness, higher contrast, slight desaturation; 'black and white' -> grayscale 100; 'warmer' -> sepia up, hueRotate small; 'vibrant / pop' -> saturate up, contrast up). Return ONLY the JSON object.",
      messages: [{ role: "user", content: instruction }],
    }),
  });
  if (!res.ok) throw new Error("Edit request failed");
  const data = await res.json();
  const block = data.content?.find((b) => b.type === "text");
  const raw = (block?.text || "").trim().replace(/^```json\s*|```$/g, "");
  return JSON.parse(raw);
}

function filterCssFromPlan(plan) {
  if (!plan) return "none";
  const parts = [];
  if (plan.brightness != null) parts.push(`brightness(${plan.brightness / 100})`);
  if (plan.contrast != null) parts.push(`contrast(${plan.contrast / 100})`);
  if (plan.saturate != null) parts.push(`saturate(${plan.saturate / 100})`);
  if (plan.hueRotate) parts.push(`hue-rotate(${plan.hueRotate}deg)`);
  if (plan.sepia) parts.push(`sepia(${plan.sepia / 100})`);
  if (plan.grayscale) parts.push(`grayscale(${plan.grayscale / 100})`);
  if (plan.blur) parts.push(`blur(${plan.blur}px)`);
  return parts.length ? parts.join(" ") : "none";
}

/* Photo editor: real, working — upload a photo, describe the edit, Martin-AI
   returns filter parameters which are actually applied to the image. */
function PhotoEditorSheet({ onClose, t }) {
  const [image, setImage] = useState(null);
  const [instruction, setInstruction] = useState("");
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState([]); // list of applied edit summaries
  const fileInputRef = useRef(null);

  const handleFile = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { setImage(reader.result); setPlan(null); setHistory([]); };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const applyEdit = async () => {
    if (!instruction.trim() || !image) return;
    setLoading(true);
    setError("");
    try {
      const newPlan = await callMartinAIEditPlan(instruction.trim());
      setPlan(newPlan);
      setHistory((prev) => [...prev, newPlan.summary || instruction.trim()]);
      setInstruction("");
    } catch (e) {
      setError("Couldn't process that edit — try describing it differently.");
    } finally {
      setLoading(false);
    }
  };

  const download = () => {
    if (!image) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.filter = filterCssFromPlan(plan);
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "martin-ai-edit.png";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
    };
    img.src = image;
  };

  const reset = () => { setPlan(null); setHistory([]); };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 92, display: "flex", flexDirection: "column", background: t.bg, backgroundImage: t.bgGradient }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "16px 16px 12px",
          background: t.surfaceStrong,
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          borderBottom: `1px solid ${t.divider}`,
        }}
      >
        <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
          <X size={20} color={t.text} />
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 7, flex: 1 }}>
          <Wand2 size={16} color={t.accent} />
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>AI Photo Editor</span>
        </div>
        {image && plan && (
          <button onClick={download} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
            <Download size={18} color={t.accent} />
          </button>
        )}
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "16px" }}>
        <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFile} style={{ display: "none" }} />

        {!image ? (
          <button
            onClick={() => fileInputRef.current?.click()}
            style={{
              width: "100%",
              aspectRatio: "4/5",
              borderRadius: 18,
              border: `1.6px dashed ${t.surfaceBorder}`,
              background: t.surface,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              cursor: "pointer",
            }}
          >
            <div style={{ width: 52, height: 52, borderRadius: 16, background: `${t.accent}1f`, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ImageIcon size={22} color={t.accent} />
            </div>
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>Upload a photo to edit</span>
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim, maxWidth: 220, textAlign: "center" }}>
              Then describe the edit in plain English — Martin-AI figures out the adjustments
            </span>
          </button>
        ) : (
          <>
            <div style={{ position: "relative", width: "100%", aspectRatio: "4/5", borderRadius: 18, overflow: "hidden" }}>
              <img src={image} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", filter: filterCssFromPlan(plan), transition: "filter 0.4s ease" }} />
              {loading && (
                <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(0,0,0,0.55)", padding: "10px 16px", borderRadius: 20 }}>
                    <Wand2 size={14} color="#fff" />
                    <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: "#fff" }}>Martin-AI is editing…</span>
                  </div>
                </div>
              )}
              <button
                onClick={() => fileInputRef.current?.click()}
                style={{ position: "absolute", top: 10, right: 10, width: 30, height: 30, borderRadius: "50%", background: "rgba(0,0,0,0.45)", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
              >
                <Camera size={14} color="#fff" />
              </button>
              {plan && (
                <button
                  onClick={reset}
                  style={{ position: "absolute", top: 10, left: 10, width: 30, height: 30, borderRadius: "50%", background: "rgba(0,0,0,0.45)", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                >
                  <RotateCcw size={13} color="#fff" />
                </button>
              )}
            </div>

            {history.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
                {history.map((h, i) => (
                  <span key={i} style={{ display: "flex", alignItems: "center", gap: 5, background: `${t.accent}1a`, color: t.accent, padding: "5px 10px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 11, fontWeight: 600 }}>
                    <Wand2 size={10} /> {h}
                  </span>
                ))}
              </div>
            )}

            {error && <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: "#FF4D4D", marginTop: 10 }}>{error}</div>}

            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && applyEdit()}
                placeholder="e.g. 'make it moody and cinematic'"
                style={{ flex: 1, border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 20, padding: "10px 14px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", minWidth: 0 }}
              />
              <button
                onClick={applyEdit}
                disabled={!instruction.trim() || loading}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: "50%",
                  border: "none",
                  background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: !instruction.trim() || loading ? "default" : "pointer",
                  opacity: !instruction.trim() || loading ? 0.5 : 1,
                  flexShrink: 0,
                }}
              >
                <Wand2 size={16} color="#fff" />
              </button>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
              {["black and white", "warmer and vintage", "vibrant and punchy", "moody and cinematic", "soft and dreamy"].map((s) => (
                <button
                  key={s}
                  onClick={() => setInstruction(s)}
                  style={{ padding: "6px 11px", borderRadius: 16, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 11, cursor: "pointer" }}
                >
                  {s}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function MartinAIScreen({ messages, loading, onSend, onSaveGenerated, conversations, activeConversationId, allChats, savedMedia, dataSaver = false, onClearChat, onDeleteMessage, onForwardMessage, onSaveMedia, onDownloadMedia, onRemoveSavedMedia, onSelectConversation, onNewConversation, onRenameConversation, onDeleteConversation, onPreviewImage, appearance, moodId = "happy", t }) {
  const [text, setText] = useState("");
  const [toast, setToast] = useState("");
  const [voiceListening, setVoiceListening] = useState(false);
  const [mode, setMode] = useState(null); // null | "generate" | "editor"
  const [genPrompt, setGenPrompt] = useState("");
  const [genKind, setGenKind] = useState("image"); // "image" | "video"
  const [genLoading, setGenLoading] = useState(false);
  const [genError, setGenError] = useState("");
  const [genStatusText, setGenStatusText] = useState("");
  const [genStartedAt, setGenStartedAt] = useState(null);
  const [genElapsed, setGenElapsed] = useState(0);
  const generationAbortRef = useRef(null);
  const speechRecognitionRef = useRef(null);
  const generated = messages.flatMap((message) => (message.attachments || [])
    .filter((attachment) => attachment.generated)
    .map((attachment, index) => ({
      id: `${message.id}-${index}`,
      prompt: attachment.prompt,
      kind: attachment.kind,
      mediaUrl: attachment.mediaUrl || attachment.dataUrl,
    })));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [actionMessage, setActionMessage] = useState(null);
  const [forwardingMessage, setForwardingMessage] = useState(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [pendingImage, setPendingImage] = useState(null);
  const scrollRef = useRef(null);
  const photoInputRef = useRef(null);
  const aiBackground = CHAT_BACKGROUND_THEMES.find((item) => item.id === appearance?.chatTheme) || CHAT_BACKGROUND_THEMES[0];
  const aiBubbleShape = CHAT_BUBBLE_SHAPES.find((item) => item.id === appearance?.bubbleShape) || CHAT_BUBBLE_SHAPES[0];
  const aiSentText = readableTextColor(appearance?.sentBubbleColor || "#3d7eff");
  const aiReceivedText = readableTextColor(appearance?.receivedBubbleColor || "#30323c");

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return undefined;
    const frame = requestAnimationFrame(() => {
      container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [messages, loading]);

  useEffect(() => () => speechRecognitionRef.current?.abort(), []);

  useEffect(() => {
    if (!genLoading || !genStartedAt) return undefined;
    const timer = setInterval(() => setGenElapsed(Math.floor((Date.now() - genStartedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [genLoading, genStartedAt]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2200);
  };

  const handleCopyAIMessage = async () => {
    try {
      const result = await copyMessageContent(actionMessage);
      setActionMessage(null);
      showToast(result);
    } catch (error) {
      showToast(error.message || "Could not copy this message.");
    }
  };

  const handleDeleteAIChoice = async (scope) => {
    try {
      await onDeleteMessage(actionMessage.id, scope);
      setActionMessage(null);
      showToast(scope === "everyone" ? "Message removed" : "Message hidden");
    } catch (error) {
      showToast(error.message || "Message could not be deleted.");
    }
  };

  const handleSaveAIMedia = async (...args) => {
    try {
      await onSaveMedia(...args);
      setActionMessage(null);
      showToast("Saved privately");
    } catch (error) {
      showToast(error.message || "Media could not be saved.");
    }
  };

  const handleDownloadAIMedia = async (...args) => {
    try {
      await onDownloadMedia(...args);
      setActionMessage(null);
      showToast("Download started");
    } catch (error) {
      showToast(error.message || "Download failed.");
    }
  };

  const submit = (overrideText) => {
    const value = (overrideText ?? text).trim();
    if ((!value && !pendingImage) || loading) return;
    onSend(value, pendingImage ? [{ dataUrl: pendingImage.dataUrl, fileName: pendingImage.fileName }] : []);
    setText("");
    setPendingImage(null);
  };

  const selectPhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("Choose an image file.");
      return;
    }
    try {
      const dataUrl = await prepareImageUpload(file, dataSaver);
      if (Math.floor((dataUrl.split(",")[1]?.length || 0) * 0.75) > 3.5 * 1024 * 1024) {
        showToast("AI chat photos must be 3.5 MB or smaller. Turn on Data saver to reduce photo sizes.");
        return;
      }
      setPendingImage({ dataUrl, fileName: file.name });
    } catch (error) {
      showToast(error.message);
    }
  };

  const toggleVoiceInput = () => {
    if (voiceListening) {
      speechRecognitionRef.current?.stop();
      return;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      showToast("Voice input isn't supported in this browser. Try Chrome or Edge.");
      return;
    }
    const recognition = new Recognition();
    speechRecognitionRef.current = recognition;
    recognition.lang = navigator.language || "en-US";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results || [])
        .slice(event.resultIndex || 0)
        .map((result) => result[0]?.transcript || "")
        .join("")
        .trim();
      if (transcript) setText((current) => `${current}${current ? " " : ""}${transcript}`);
    };
    recognition.onerror = (event) => {
      if (event.error !== "aborted" && event.error !== "no-speech") {
        showToast(event.error === "not-allowed" ? "Allow microphone access to use voice input." : "Voice input failed. Please try again.");
      }
      setVoiceListening(false);
    };
    recognition.onend = () => {
      setVoiceListening(false);
      speechRecognitionRef.current = null;
    };
    try {
      recognition.start();
      setVoiceListening(true);
    } catch {
      speechRecognitionRef.current = null;
      setVoiceListening(false);
      showToast("Couldn't start voice input. Please try again.");
    }
  };

  const runGenerate = async () => {
    if (!genPrompt.trim() || genLoading) return;
    const controller = new AbortController();
    generationAbortRef.current = controller;
    const startedAt = Date.now();
    setGenStartedAt(startedAt);
    setGenElapsed(0);
    setGenLoading(true);
    setGenError("");
    setGenStatusText(genKind === "video" ? "Starting video generation…" : "Generating image…");
    try {
      let response = await fetch("/api/media/generate", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: genKind, prompt: genPrompt.trim(), dataSaver }),
        signal: controller.signal,
      });
      let result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Media generation failed (${response.status}).`);
      const jobId = result.jobId;
      while (response.status === 202 && jobId) {
        setGenStatusText("Video is generating. This can take several minutes.");
        await new Promise((resolve) => setTimeout(resolve, 4000));
        if (controller.signal.aborted) throw new DOMException("Stopped waiting for video generation.", "AbortError");
        response = await fetch(`/api/media/generate/jobs/${encodeURIComponent(jobId)}`, {
          credentials: "include",
          signal: controller.signal,
        });
        result = await response.json().catch(() => ({}));
        if (response.status !== 202 && !response.ok) {
          throw new Error(result.error || `Video status check failed (${response.status}).`);
        }
      }
      if (typeof result.mediaUrl !== "string") throw new Error("The media provider returned no generated media.");
      let generatedMediaUrl = result.mediaUrl;
      if (genKind === "image" && dataSaver && generatedMediaUrl.startsWith("data:image/")) {
        const generatedBlob = await fetch(generatedMediaUrl).then((imageResponse) => imageResponse.blob());
        generatedMediaUrl = await prepareImageUpload(generatedBlob, true);
      }
      await onSaveGenerated({
        conversationId: activeConversationId,
        prompt: genPrompt.trim(),
        kind: genKind,
        mediaUrl: generatedMediaUrl,
      });
      setGenPrompt("");
    } catch (error) {
      setGenError(error.name === "AbortError"
        ? "Stopped waiting. Replicate may still be generating the video and may still charge for it."
        : error.message || "Media generation failed. Please try again.");
    } finally {
      if (generationAbortRef.current === controller) generationAbortRef.current = null;
      setGenLoading(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, position: "relative", paddingBottom: 68, boxSizing: "border-box" }}>
      <input ref={photoInputRef} type="file" accept="image/*" capture="environment" onChange={selectPhoto} style={{ display: "none" }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "7px 12px", borderBottom: `1px solid ${t.divider}`, background: t.surfaceStrong }}>
        <button onClick={() => setClearConfirmOpen(true)} disabled={!activeConversationId || messages.length === 0} aria-label="Clear Martin AI conversation" title="Clear this conversation from your view" style={{ width: 38, height: 38, border: 0, background: "none", color: t.textDim, cursor: "pointer", opacity: activeConversationId && messages.length ? 1 : 0.45 }}>
          <Trash2 size={17} />
        </button>
        <button onClick={() => onPreviewImage(MARTIN_AI_MARK, "Martin AI profile picture")} aria-label="View Martin AI profile picture" title="Martin AI profile picture" style={{ width: 38, height: 38, padding: 0, border: `1px solid ${t.surfaceBorder}`, borderRadius: "50%", overflow: "hidden", background: "#000", cursor: "zoom-in" }}>
          <img src={MARTIN_AI_MARK} alt="Martin AI" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }} />
        </button>
        <button onClick={() => setHistoryOpen(true)} aria-label="View Martin AI media, documents and links" title="Media, documents and links" style={{ width: 38, height: 38, border: 0, background: "none", color: t.textDim, cursor: "pointer" }}>
          <FileText size={18} />
        </button>
      </div>
      <div ref={scrollRef} style={{ flex: "1 1 0", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", padding: "16px 16px 6px", backgroundImage: aiBackground.background, backgroundAttachment: "local" }}>
        <details style={{ margin: "0 0 12px", padding: "9px 11px", borderRadius: 12, background: t.surface, border: `1px solid ${t.surfaceBorder}` }}>
          <summary style={{ cursor: "pointer", font: "600 11.5px Inter, sans-serif", color: t.text }}>
            Conversation history{activeConversationId ? ` · ${(conversations || []).find((conversation) => conversation.id === activeConversationId)?.title || "Current chat"}` : ""}
          </summary>
          <div style={{ display: "flex", gap: 6, marginTop: 9 }}>
            <select aria-label="Conversation history" value={activeConversationId || ""} onChange={(event) => onSelectConversation(event.target.value)} style={{ flex: 1, minWidth: 0, padding: "8px 9px", borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, color: t.text, background: t.surfaceStrong, fontFamily: "'Inter', sans-serif", fontSize: 11 }}>
              {(conversations || []).map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.title}</option>)}
            </select>
            <button onClick={onNewConversation} aria-label="New conversation" title="New conversation" style={{ display: "flex", padding: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 9, background: t.surface, color: t.text, cursor: "pointer" }}><Plus size={15} /></button>
            <button onClick={onRenameConversation} aria-label="Rename conversation" title="Rename conversation" disabled={!activeConversationId} style={{ display: "flex", padding: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 9, background: t.surface, color: t.text, cursor: "pointer", opacity: activeConversationId ? 1 : 0.5 }}><Pencil size={14} /></button>
            <button onClick={onDeleteConversation} aria-label="Delete conversation" title="Delete conversation" disabled={!activeConversationId} style={{ display: "flex", padding: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 9, background: t.surface, color: t.text, cursor: "pointer", opacity: activeConversationId ? 1 : 0.5 }}><Trash2 size={14} /></button>
          </div>
        </details>
        {messages.length === 0 && mode === null && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", padding: "24px 12px 22px", gap: 12 }}>
            <button onClick={() => onPreviewImage(MARTIN_AI_MARK, "Martin AI profile picture")} aria-label="View Martin AI profile picture" style={{ width: 48, height: 48, padding: 0, border: "2px solid rgba(255,255,255,0.15)", borderRadius: 14, overflow: "hidden", background: "#000", cursor: "zoom-in" }}>
              <img src={MARTIN_AI_MARK} alt="Martin AI" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }} />
            </button>
            <div style={{ width: "100%", maxWidth: 210, borderRadius: 20, overflow: "hidden", background: "#000", boxShadow: "0 12px 30px rgba(30,140,255,0.2), 0 4px 12px rgba(255,130,20,0.1)" }}>
              <img src={MARTIN_AI_LOGO} alt="Martin AI — Smarter ideas. Real impact." style={{ display: "block", width: "100%", height: "auto", objectFit: "contain" }} />
            </div>
            <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim, lineHeight: 1.6, maxWidth: 270 }}>
              Hey, I'm Martin. Ask me anything: knowledge, code, writing, plans, or just talk it through. Be kind and we'll get along great. Disrespect me and, well, you'll find out.
            </div>

            <div style={{ display: "flex", gap: 8, width: "100%", marginTop: 6 }}>
              <button
                onClick={() => setMode("generate")}
                style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, padding: "14px 8px", borderRadius: 14, background: t.surface, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer" }}
              >
                <Clapperboard size={18} color={t.accent} />
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.text }}>Create image / video</span>
              </button>
              <button
                onClick={() => setMode("editor")}
                style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, padding: "14px 8px", borderRadius: 14, background: t.surface, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer" }}
              >
                <Wand2 size={18} color={t.accent} />
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.text }}>Edit a photo</span>
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%", marginTop: 8 }}>
              {AI_PROMPTS.map((p) => (
                <button
                  key={p}
                  onClick={() => submit(p)}
                  style={{ textAlign: "left", padding: "10px 14px", borderRadius: 12, background: t.surface, border: `1px solid ${t.surfaceBorder}`, fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.text, cursor: "pointer" }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {mode === "generate" && createPortal((
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Create image or video"
            onClick={() => setMode(null)}
            style={{ position: "fixed", inset: 0, zIndex: 110, display: "flex", alignItems: "center", justifyContent: "center", padding: 12, background: "rgba(0,0,0,0.68)" }}
          >
            <div
              onClick={(event) => event.stopPropagation()}
              style={{ width: "min(100%, 560px)", maxHeight: "100%", overflowY: "auto", padding: "12px 16px calc(16px + env(safe-area-inset-bottom))", borderRadius: 20, background: t.bg, color: t.text, boxSizing: "border-box" }}
            >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <button onClick={() => setMode(null)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
                <ChevronLeft size={18} color={t.text} />
              </button>
              <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 14.5, color: t.text }}>Create image / video</span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                background: `${t.accent}12`,
                border: `1px solid ${t.accent}33`,
                borderRadius: 12,
                padding: "10px 12px",
                marginBottom: 14,
              }}
            >
              <Info size={14} color={t.accent} style={{ marginTop: 1, flexShrink: 0 }} />
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim, lineHeight: 1.5 }}>
                In-app images use Cloudflare Workers AI first when configured, which includes a limited free daily allowance; otherwise the app uses OpenAI and its API may charge. Video generation uses Replicate and may charge. For external free options, use the Microsoft tools below.
              </span>
            </div>

            <div style={{ marginBottom: 16, padding: 12, borderRadius: 14, background: t.surface, border: `1px solid ${t.surfaceBorder}` }}>
              <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 700, color: t.text, marginBottom: 8 }}>
                Free external generators
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <a
                  href="https://www.bing.com/images/create/ai-image-generator"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ flex: 1, textAlign: "center", textDecoration: "none", padding: "10px 8px", borderRadius: 11, background: `${t.accent}18`, color: t.accent, fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 700 }}
                >
                  Create a free image
                </a>
                <a
                  href="https://bingapp.microsoft.com/bing"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ flex: 1, textAlign: "center", textDecoration: "none", padding: "10px 8px", borderRadius: 11, background: `${t.accent}18`, color: t.accent, fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 700 }}
                >
                  Create a free video
                </a>
              </div>
              <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: t.textDim, lineHeight: 1.45, marginTop: 8 }}>
                Microsoft account, availability, and daily limits may apply. Video Creator is available in the Bing mobile app. Download creations there, then upload them in Converse.
              </div>
            </div>

            <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, fontWeight: 600, color: t.textDim, marginBottom: 8 }}>
              Generate here (Cloudflare free daily allowance when configured; otherwise OpenAI/Replicate may charge)
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              {["image", "video"].map((k) => (
                <button
                  key={k}
                  onClick={() => {
                    setGenKind(k);
                    setGenError("");
                  }}
                  style={{
                    flex: 1,
                    padding: "9px 0",
                    borderRadius: 12,
                    border: `1px solid ${genKind === k ? t.accent : t.surfaceBorder}`,
                    background: genKind === k ? `${t.accent}1a` : t.surface,
                    color: genKind === k ? t.accent : t.textDim,
                    fontFamily: "'Inter', sans-serif",
                    fontWeight: 600,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  {k === "image" ? "Image" : "Video"}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
              <input
                value={genPrompt}
                onChange={(e) => setGenPrompt(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runGenerate()}
                placeholder={genKind === "image" ? "Describe the image…" : "Describe the video…"}
                style={{ flex: 1, border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 20, padding: "10px 14px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", minWidth: 0 }}
              />
              <button
                onClick={runGenerate}
                disabled={!genPrompt.trim() || genLoading}
                style={{
                  width: 40, height: 40, borderRadius: "50%", border: "none",
                  background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  cursor: !genPrompt.trim() || genLoading ? "default" : "pointer",
                  opacity: !genPrompt.trim() || genLoading ? 0.5 : 1, flexShrink: 0,
                }}
              >
                {genKind === "image" ? <ImageIcon size={16} color="#fff" /> : <Clapperboard size={16} color="#fff" />}
              </button>
            </div>

            {genLoading && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "12px 0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Loader2 size={15} color={t.accent} style={{ animation: "spin360 0.8s linear infinite", flexShrink: 0 }} />
                  <span role="status" style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>
                    {genStatusText} {Math.floor(genElapsed / 60)}:{String(genElapsed % 60).padStart(2, "0")}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => generationAbortRef.current?.abort()}
                  style={{ border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.textDim, borderRadius: 10, padding: "6px 9px", fontFamily: "'Inter', sans-serif", fontSize: 10.5, cursor: "pointer", flexShrink: 0 }}
                >
                  Stop waiting
                </button>
              </div>
            )}
            {genError && (
              <div role="alert" style={{ padding: "10px 12px", marginBottom: 10, borderRadius: 12, background: "rgba(255,77,77,0.1)", color: "#FF6B6B", fontFamily: "'Inter', sans-serif", fontSize: 12, lineHeight: 1.45 }}>
                {genError}
                {genKind === "image" && /quota|rate limit/i.test(genError) && (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6, marginTop: 8 }}>
                    <a href="https://platform.openai.com/settings/organization/billing/overview" target="_blank" rel="noopener noreferrer" style={{ color: "#FF8A8A", fontWeight: 700 }}>
                      Check OpenAI API billing and usage
                    </a>
                    <a href="https://developers.cloudflare.com/workers-ai/get-started/rest-api/" target="_blank" rel="noopener noreferrer" style={{ color: "#FF8A8A", fontWeight: 700 }}>
                      Set up free Cloudflare image generation
                    </a>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {generated.map((g) => (
                <div key={g.id} style={{ borderRadius: 16, overflow: "hidden", border: `1px solid ${t.surfaceBorder}` }}>
                  {g.kind === "video"
                    ? <video src={g.mediaUrl} controls playsInline style={{ display: "block", width: "100%", maxHeight: 420, background: "#000" }} />
                    : <img src={g.mediaUrl} alt={g.prompt} style={{ display: "block", width: "100%", aspectRatio: "1/1", objectFit: "contain", background: "#111" }} />}
                  <div style={{ padding: "9px 12px", background: t.surface }}>
                    <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>{g.prompt}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          </div>
        ), document.body)}

        {messages.length > 0 && (() => {
          const mood = MARTIN_MOODS[moodId] || MARTIN_MOODS.happy;
          return (
            <div style={{ position: "sticky", top: 0, zIndex: 2, display: "flex", justifyContent: "center", marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 11px", borderRadius: 14, background: t.surfaceStrong, backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)", border: `1px solid ${mood.color}55`, transition: "all 0.4s ease" }}>
                <span style={{ fontSize: 13 }}>{mood.emoji}</span>
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, fontWeight: 600, color: mood.color }}>{mood.label}</span>
              </div>
            </div>
          );
        })()}

        {messages.map((m) => (
          <div key={m.id} style={{ display: "flex", gap: 8, marginBottom: 14, flexDirection: m.role === "user" ? "row-reverse" : "row" }}>
            {m.role === "assistant" && (
              <button onClick={() => onPreviewImage(MARTIN_AI_MARK, "Martin AI profile picture")} aria-label="View Martin AI profile picture" style={{ width: 26, height: 26, borderRadius: 8, overflow: "hidden", flexShrink: 0, marginTop: 2, padding: 0, border: "none", cursor: "zoom-in" }}>
                <img src={MARTIN_AI_MARK} alt="Martin AI" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              </button>
            )}
            <div
              style={{
                maxWidth: "78%",
                minWidth: 0,
                padding: "10px 13px",
                borderRadius: aiBubbleShape.radius,
                borderBottomRightRadius: m.role === "user" ? Math.min(4, aiBubbleShape.radius) : aiBubbleShape.radius,
                borderBottomLeftRadius: m.role === "user" ? aiBubbleShape.radius : Math.min(4, aiBubbleShape.radius),
                background: m.role === "user" ? (appearance?.sentBubbleColor || "#3d7eff") : (appearance?.receivedBubbleColor || "#30323c"),
                border: `1px solid ${m.role === "user" ? "rgba(255,255,255,0.18)" : t.surfaceBorder}`,
                overflowWrap: "anywhere",
                wordBreak: "break-word",
              }}
            >
              {m.attachments?.map((attachment, index) => (
                attachment.generated && attachment.kind === "video"
                  ? <video key={`${attachment.prompt}-${index}`} src={attachment.mediaUrl} controls playsInline style={{ display: "block", width: "min(300px, 100%)", maxHeight: 260, marginBottom: m.content ? 8 : 0, borderRadius: 10, background: "#000" }} />
                  : <button key={`${attachment.fileName || attachment.prompt}-${index}`} onClick={() => onPreviewImage(attachment.mediaUrl || attachment.dataUrl, attachment.prompt || attachment.fileName || "Shared photo")} aria-label={`View ${attachment.prompt || attachment.fileName || "shared photo"}`} style={{ display: "block", width: "min(220px, 100%)", marginBottom: m.content ? 8 : 0, padding: 0, border: 0, borderRadius: 10, overflow: "hidden", background: "#000", cursor: "zoom-in" }}>
                    <img src={attachment.mediaUrl || attachment.dataUrl} alt={attachment.prompt || attachment.fileName || "Shared photo"} style={{ display: "block", width: "100%", maxHeight: 240, objectFit: "cover" }} />
                  </button>
              ))}
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: m.role === "user" ? aiSentText : aiReceivedText, lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word" }}>
                {m.content}
              </span>
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
                <button onClick={() => setActionMessage(m)} aria-label="More message actions" title="Message actions" style={{ display: "flex", padding: 3, border: 0, background: "none", color: m.role === "user" ? "rgba(255,255,255,0.72)" : t.textDim, cursor: "pointer" }}>
                  <MoreVertical size={15} />
                </button>
              </div>
            </div>
          </div>
        ))}

        {loading && (
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            <div style={{ width: 26, height: 26, borderRadius: 8, overflow: "hidden", flexShrink: 0 }}>
              <img src={MARTIN_AI_MARK} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
            <div style={{ padding: "11px 14px", borderRadius: 16, borderBottomLeftRadius: 4, background: t.surface, border: `1px solid ${t.surfaceBorder}`, display: "flex", gap: 4 }}>
              {[0, 1, 2].map((i) => (
                <span key={i} style={{ width: 6, height: 6, borderRadius: "50%", background: t.textDim, animation: "convBounce 1.1s infinite ease-in-out", animationDelay: `${i * 0.15}s` }} />
              ))}
            </div>
          </div>
        )}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 12px calc(10px + env(safe-area-inset-bottom))",
          background: t.surfaceStrong,
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          borderTop: `1px solid ${t.divider}`,
        }}
      >
        <button onClick={() => setMode("editor")} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 6, flexShrink: 0 }}>
          <Wand2 size={18} color={t.textDim} />
        </button>
        <button onClick={() => photoInputRef.current?.click()} aria-label="Attach a photo to Martin AI" title="Attach a photo" style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 6, flexShrink: 0 }}>
          <ImageIcon size={18} color={t.textDim} />
        </button>
        <button onClick={() => setMode("generate")} aria-label="Generate an image or video" title="Generate an image or video" style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 6, flexShrink: 0 }}>
          <Sparkles size={17} color={t.textDim} />
        </button>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder="Ask Martin-AI…"
          style={{
            flex: 1,
            border: `1px solid ${t.surfaceBorder}`,
            background: t.surface,
            borderRadius: 20,
            padding: "9px 14px",
            fontFamily: "'Inter', sans-serif",
            fontSize: 13.5,
            color: t.text,
            outline: "none",
            minWidth: 0,
          }}
        />
        {text.trim() || pendingImage ? (
          <button onClick={() => submit()} style={{ width: 36, height: 36, borderRadius: "50%", border: "none", background: t.accent, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
            <Send size={15} color="#fff" />
          </button>
        ) : (
          <button
            type="button"
            onClick={toggleVoiceInput}
            aria-label={voiceListening ? "Stop voice input" : "Start voice input"}
            title={voiceListening ? "Stop voice input" : "Start voice input"}
            style={{ width: 36, height: 36, borderRadius: "50%", border: "none", background: voiceListening ? `${t.accent}22` : t.surface, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}
          >
            <Mic size={17} color={voiceListening ? t.accent : t.textDim} />
          </button>
        )}
      </div>

      {pendingImage && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 12px", background: t.surfaceStrong, borderTop: `1px solid ${t.divider}` }}>
          <img src={pendingImage.dataUrl} alt="Photo to send" style={{ width: 42, height: 42, borderRadius: 7, objectFit: "cover" }} />
          <span style={{ minWidth: 0, flex: 1, color: t.textDim, font: "11px Inter, sans-serif", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pendingImage.fileName}</span>
          <button onClick={() => setPendingImage(null)} aria-label="Remove attached photo" style={{ border: 0, background: "none", color: t.textDim, cursor: "pointer" }}><X size={16} /></button>
        </div>
      )}

      {mode === "editor" && <PhotoEditorSheet onClose={() => setMode(null)} t={t} />}

      {historyOpen && (
        <MediaHistorySheet
          messages={messages}
          savedMedia={savedMedia}
          onPreviewImage={onPreviewImage}
          onSaveMedia={handleSaveAIMedia}
          onDownloadMedia={handleDownloadAIMedia}
          onRemoveSavedMedia={async (mediaId) => {
            try {
              await onRemoveSavedMedia(mediaId);
              showToast("Removed from saved media");
            } catch (error) {
              showToast(error.message || "Saved media could not be removed.");
            }
          }}
          onClose={() => setHistoryOpen(false)}
          t={t}
        />
      )}

      {actionMessage && (
        <MessageActionsSheet
          message={actionMessage}
          isMine={actionMessage.role === "user"}
          onClose={() => setActionMessage(null)}
          onCopy={handleCopyAIMessage}
          onDelete={handleDeleteAIChoice}
          onForward={() => setForwardingMessage(actionMessage)}
          onSaveMedia={handleSaveAIMedia}
          onDownloadMedia={handleDownloadAIMedia}
          t={t}
        />
      )}

      {forwardingMessage && (
        <ForwardSheet
          chats={allChats || []}
          currentChatId={null}
          onClose={() => setForwardingMessage(null)}
          onPick={async (targetChatId) => {
            try {
              const forwarded = await onForwardMessage(forwardingMessage, targetChatId);
              if (!forwarded) throw new Error("Message could not be forwarded.");
              setForwardingMessage(null);
              setActionMessage(null);
              showToast("Message forwarded");
            } catch (error) {
              showToast(error.message || "Message could not be forwarded.");
            }
          }}
          t={t}
        />
      )}

      {clearConfirmOpen && (
        <ConfirmModal
          title="Clear this Martin AI chat?"
          body="Messages will be hidden only in your account. Saved media remains available."
          confirmLabel="Clear chat"
          danger
          onConfirm={async () => {
            try {
              await onClearChat();
              setClearConfirmOpen(false);
              showToast("Conversation cleared from your view");
            } catch (error) {
              showToast(error.message || "Conversation could not be cleared.");
            }
          }}
          onCancel={() => setClearConfirmOpen(false)}
          t={t}
        />
      )}

      {toast && (
        <div
          style={{
            position: "absolute",
            bottom: 74,
            left: "50%",
            transform: "translateX(-50%)",
            background: t.surfaceStrong,
            border: `1px solid ${t.surfaceBorder}`,
            backdropFilter: "blur(14px)",
            padding: "9px 16px",
            borderRadius: 20,
            fontFamily: "'Inter', sans-serif",
            fontSize: 12,
            color: t.text,
            whiteSpace: "nowrap",
            boxShadow: t.shadow,
            zIndex: 25,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------
   SETTINGS
--------------------------------------------------------- */
function ToggleSwitch({ on, onClick, t }) {
  return (
    <button
      onClick={onClick}
      style={{
        width: 42,
        height: 24,
        borderRadius: 20,
        border: "none",
        cursor: "pointer",
        background: on ? `linear-gradient(135deg, ${t.accent}, #FF3D6A)` : t.surfaceBorder,
        position: "relative",
        flexShrink: 0,
        transition: "background 0.25s ease",
      }}
    >
      <span
        style={{
          position: "absolute",
          top: 3,
          left: on ? 21 : 3,
          width: 18,
          height: 18,
          borderRadius: "50%",
          background: "#fff",
          boxShadow: "0 2px 6px rgba(0,0,0,0.25)",
          transition: "left 0.25s cubic-bezier(.16,1,.3,1)",
        }}
      />
    </button>
  );
}

function ConfirmModal({ title, body, confirmLabel, danger, onConfirm, onCancel, t, children, confirmDisabled = false }) {
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 90, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ width: "100%", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: "22px 22px calc(24px + env(safe-area-inset-bottom))", border: `1px solid ${t.surfaceBorder}` }}>
        {danger && (
          <div style={{ width: 44, height: 44, borderRadius: 14, background: "rgba(255,61,61,0.14)", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 14 }}>
            <AlertTriangle size={20} color="#FF4D4D" />
          </div>
        )}
        <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 17, color: t.text, marginBottom: 8 }}>{title}</div>
        <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.textDim, lineHeight: 1.55, marginBottom: 20 }}>{body}</div>
        {children}
        <button
          onClick={onConfirm}
          disabled={confirmDisabled}
          style={{
            width: "100%",
            padding: "13px 0",
            borderRadius: 14,
            border: "none",
            cursor: confirmDisabled ? "not-allowed" : "pointer",
            opacity: confirmDisabled ? 0.55 : 1,
            marginBottom: 10,
            background: danger ? "#FF4D4D" : `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
            color: "#fff",
            fontFamily: "'Inter', sans-serif",
            fontWeight: 600,
            fontSize: 14,
          }}
        >
          {confirmLabel}
        </button>
        <button
          onClick={onCancel}
          style={{ width: "100%", padding: "13px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer", background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14 }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------
   SETTINGS SUB-SCREENS
--------------------------------------------------------- */
function SubPage({ title, onBack, children, t }) {
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 60, display: "flex", flexDirection: "column", background: t.bg, backgroundImage: t.bgGradient }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "16px 16px 12px",
          background: t.surfaceStrong,
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          borderBottom: `1px solid ${t.divider}`,
        }}
      >
        <button onClick={onBack} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
          <ChevronLeft size={22} color={t.text} />
        </button>
        <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 17, color: t.text }}>{title}</span>
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: "14px 16px 30px" }}>{children}</div>
    </div>
  );
}

function ToggleRow({ label, desc, on, onClick, t }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{label}</div>
        {desc && <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim, marginTop: 2 }}>{desc}</div>}
      </div>
      <ToggleSwitch on={on} onClick={onClick} t={t} />
    </div>
  );
}

function ToggleGroupScreen({ title, items, values, onToggle, onBack, t }) {
  return (
    <SubPage title={title} onBack={onBack} t={t}>
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
        {items.map((it, i) => (
          <div key={it.key} style={{ borderBottom: i < items.length - 1 ? `1px solid ${t.divider}` : "none" }}>
            {it.unavailable ? (
              <div style={{ display: "flex", alignItems: "center", gap: 12, padding: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{it.label}</div>
                  <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim, marginTop: 2 }}>{it.desc}</div>
                </div>
                <span style={{ flexShrink: 0, font: "600 10px Inter, sans-serif", color: t.textDim, padding: "4px 8px", borderRadius: 10, background: t.bg }}>Unavailable</span>
              </div>
            ) : (
              <ToggleRow label={it.label} desc={it.desc} on={!!values[it.key]} onClick={() => onToggle(it.key)} t={t} />
            )}
          </div>
        ))}
      </div>
    </SubPage>
  );
}

function InfoPage({ title, paragraphs, onBack, t }) {
  return (
    <SubPage title={title} onBack={onBack} t={t}>
      {paragraphs.map((p, i) => (
        <p key={i} style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.textDim, lineHeight: 1.65, marginBottom: 14 }}>{p}</p>
      ))}
    </SubPage>
  );
}

function InfoListScreen({ title, rows, onBack, t }) {
  return (
    <SubPage title={title} onBack={onBack} t={t}>
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
        {rows.map((r, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px", borderBottom: i < rows.length - 1 ? `1px solid ${t.divider}` : "none" }}>
            <div style={{ width: 34, height: 34, borderRadius: 10, background: `${t.accent}1f`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <r.icon size={15} color={t.accent} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{r.title}</div>
              <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim, marginTop: 1 }}>{r.subtitle}</div>
            </div>
            {r.tag && <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 10, fontWeight: 700, color: t.accent, background: `${t.accent}1f`, padding: "3px 8px", borderRadius: 10 }}>{r.tag}</span>}
          </div>
        ))}
      </div>
    </SubPage>
  );
}

function AccountListScreen({ title, icon: Icon, emptyText, chats, flag, unsetLabel, onUnset, onBack, t }) {
  const list = chats.filter((c) => c[flag] && !c.isGroup);
  return (
    <SubPage title={title} onBack={onBack} t={t}>
      {list.length === 0 ? (
        <StubScreen icon={Icon} title={`No ${title.toLowerCase()}`} body={emptyText} t={t} />
      ) : (
        <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
          {list.map((c, i) => (
            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px", borderBottom: i < list.length - 1 ? `1px solid ${t.divider}` : "none" }}>
              <Avatar initials={c.initials} grad={c.grad} size={38} t={t} />
              <span style={{ flex: 1, fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{c.name}</span>
              <button
                onClick={() => onUnset(c.id)}
                style={{ padding: "6px 13px", borderRadius: 20, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 11.5, cursor: "pointer" }}
              >
                {unsetLabel}
              </button>
            </div>
          ))}
        </div>
      )}
    </SubPage>
  );
}

function PasswordScreen({ onBack, t }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const fieldStyle = { width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "10px 13px", fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, outline: "none", marginBottom: 12 };

  const submit = () => {
    if (!current || !next || !confirm) return setError("Fill in all fields.");
    if (next.length < 6) return setError("New password must be at least 6 characters.");
    if (next !== confirm) return setError("New passwords don't match.");
    setError("");
    setDone(true);
    setCurrent(""); setNext(""); setConfirm("");
    setTimeout(() => setDone(false), 2200);
  };

  return (
    <SubPage title="Password" onBack={onBack} t={t}>
      <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Current password</label>
      <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} style={fieldStyle} />
      <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>New password</label>
      <input type="password" value={next} onChange={(e) => setNext(e.target.value)} style={fieldStyle} />
      <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Confirm new password</label>
      <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} style={fieldStyle} />
      {error && <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: "#FF4D4D", marginBottom: 10 }}>{error}</div>}
      {done && <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: "#2ECC71", marginBottom: 10 }}>Password updated ✓</div>}
      <button onClick={submit} style={{ width: "100%", padding: "13px 0", borderRadius: 14, border: "none", cursor: "pointer", background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 14, marginTop: 4 }}>
        Update password
      </button>
    </SubPage>
  );
}

function ReportProblemScreen({ onBack, t }) {
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  return (
    <SubPage title="Report a problem" onBack={onBack} t={t}>
      {sent ? (
        <div style={{ textAlign: "center", padding: "40px 10px" }}>
          <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, marginBottom: 6 }}>Thanks — we got your report ✓</div>
          <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim }}>Our team will take a look shortly.</div>
        </div>
      ) : (
        <>
          <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim, marginBottom: 10, lineHeight: 1.5 }}>
            Tell us what went wrong. Include as much detail as you can.
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            placeholder="Describe the problem…"
            style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "10px 13px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", resize: "none", marginBottom: 14 }}
          />
          <button
            onClick={() => text.trim() && setSent(true)}
            disabled={!text.trim()}
            style={{ width: "100%", padding: "13px 0", borderRadius: 14, border: "none", cursor: text.trim() ? "pointer" : "default", opacity: text.trim() ? 1 : 0.5, background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 14 }}
          >
            Submit report
          </button>
        </>
      )}
    </SubPage>
  );
}

const LANGUAGES = ["English", "Español", "Français", "Português", "العربية", "Kiswahili", "Igbo", "Yorùbá"];

function LanguageScreen({ language, onSelect, onBack, t }) {
  return (
    <SubPage title="Language" onBack={onBack} t={t}>
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
        {LANGUAGES.map((l, i) => (
          <button
            key={l}
            onClick={() => onSelect(l)}
            style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "13px 14px", background: "none", border: "none", borderBottom: i < LANGUAGES.length - 1 ? `1px solid ${t.divider}` : "none", cursor: "pointer", textAlign: "left" }}
          >
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text }}>{l}</span>
            {language === l && <Check size={16} color={t.accent} />}
          </button>
        ))}
      </div>
    </SubPage>
  );
}

function AccessibilityScreen({ reduceMotion, setReduceMotion, largerText, setLargerText, onBack, t }) {
  return (
    <SubPage title="Accessibility" onBack={onBack} t={t}>
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
        <ToggleRow label="Reduce motion" desc="Turns off animations and transitions across the app" on={reduceMotion} onClick={() => setReduceMotion((v) => !v)} t={t} />
        <div style={{ borderTop: `1px solid ${t.divider}` }} />
        <ToggleRow label="Larger text" desc="Scales up text and icons throughout the app" on={largerText} onClick={() => setLargerText((v) => !v)} t={t} />
      </div>
    </SubPage>
  );
}

function DataUsageScreen({ profile, chats, onBack, t }) {
  const totalMessages = chats.reduce((s, c) => s + c.messages.length, 0);
  const stats = [
    { label: "Photos & videos sent", value: chats.reduce((s, c) => s + c.messages.filter((m) => m.kind === "photo" || m.kind === "video").length, 0) },
    { label: "Voice notes sent", value: chats.reduce((s, c) => s + c.messages.filter((m) => m.voice).length, 0) },
    { label: "Total messages", value: totalMessages },
    { label: "Conversations", value: chats.length },
    { label: "Estimated data used this month", value: `${(totalMessages * 0.02 + 1.4).toFixed(1)} MB` },
  ];

  const download = () => {
    const payload = JSON.stringify({ profile, chats, exportedAt: new Date().toISOString() }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "converse-data-export.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <SubPage title="Data usage" onBack={onBack} t={t}>
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden", marginBottom: 18 }}>
        {stats.map((s, i) => (
          <div key={s.label} style={{ display: "flex", justifyContent: "space-between", padding: "12px 14px", borderBottom: i < stats.length - 1 ? `1px solid ${t.divider}` : "none" }}>
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text }}>{s.label}</span>
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 700, color: t.text }}>{s.value}</span>
          </div>
        ))}
      </div>
      <button onClick={download} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "13px 0", borderRadius: 14, border: "none", cursor: "pointer", background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 14 }}>
        <Database size={15} /> Download your data (.json)
      </button>
    </SubPage>
  );
}

function ThemeScreen({ themeMode, setThemeMode, onBack, t }) {
  const OPTIONS = [
    { key: "light", label: "Light", desc: "Always use the light appearance", icon: Sun },
    { key: "dark", label: "Dark", desc: "Always use the dark appearance", icon: Moon },
    { key: "device", label: "Device", desc: "Match your system's appearance automatically", icon: Smartphone },
  ];
  return (
    <SubPage title="Theme" onBack={onBack} t={t}>
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
        {OPTIONS.map((o, i) => {
          const Icon = o.icon;
          const isActive = themeMode === o.key;
          return (
            <button
              key={o.key}
              onClick={() => setThemeMode(o.key)}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "13px 14px",
                background: "none",
                border: "none",
                borderBottom: i < OPTIONS.length - 1 ? `1px solid ${t.divider}` : "none",
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <div style={{ width: 34, height: 34, borderRadius: 10, background: `${t.accent}1f`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Icon size={16} color={t.accent} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, fontWeight: 600, color: t.text }}>{o.label}</div>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim, marginTop: 1 }}>{o.desc}</div>
              </div>
              {isActive && <CheckCircle2 size={18} color={t.accent} />}
            </button>
          );
        })}
      </div>
    </SubPage>
  );
}

function SwitchAccountScreen({ profile, otherAccounts, onSwitch, onAddAccount, onBack, t }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [toast, setToast] = useState("");

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1700);
  };

  const submitAdd = () => {
    if (!name.trim() || !username.trim()) return;
    onAddAccount({ name: name.trim(), username: username.trim().replace(/\s+/g, "").toLowerCase() });
    setName("");
    setUsername("");
    setAdding(false);
  };

  return (
    <SubPage title="Switch account" onBack={onBack} t={t}>
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden", marginBottom: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderBottom: otherAccounts.length > 0 ? `1px solid ${t.divider}` : "none" }}>
          <Avatar initials="YOU" grad={profile.avatarGrad} image={profile.avatarImage} size={38} t={t} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{profile.username}</div>
            <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>{profile.name}</div>
          </div>
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, fontWeight: 700, color: t.accent, background: `${t.accent}1f`, padding: "3px 8px", borderRadius: 10 }}>Current</span>
        </div>
        {otherAccounts.map((a, i) => (
          <button
            key={a.username}
            onClick={() => { onSwitch(a); showToast(`Switched to ${a.username}`); }}
            style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", background: "none", border: "none", borderBottom: i < otherAccounts.length - 1 ? `1px solid ${t.divider}` : "none", cursor: "pointer", textAlign: "left" }}
          >
            <Avatar initials={a.username.slice(0, 2).toUpperCase()} grad={a.avatarGrad} image={a.avatarImage} size={38} t={t} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>{a.username}</div>
              <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>{a.name}</div>
            </div>
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.accent }}>Switch</span>
          </button>
        ))}
      </div>

      {adding ? (
        <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: 14 }}>
          <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Alex Rivera" style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.bg, borderRadius: 10, padding: "9px 12px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", marginBottom: 10 }} />
          <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Username</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. alex.rivera" style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.bg, borderRadius: 10, padding: "9px 12px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", marginBottom: 12 }} />
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => setAdding(false)} style={{ flex: 1, padding: "11px 0", borderRadius: 12, border: `1px solid ${t.surfaceBorder}`, background: "none", color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Cancel</button>
            <button onClick={submitAdd} disabled={!name.trim() || !username.trim()} style={{ flex: 1, padding: "11px 0", borderRadius: 12, border: "none", background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, cursor: "pointer", opacity: !name.trim() || !username.trim() ? 0.5 : 1 }}>Create</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setAdding(true)} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "13px 0", borderRadius: 14, border: `1.5px dashed ${t.surfaceBorder}`, background: "none", color: t.accent, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}>
          <UserPlus size={15} /> Add account
        </button>
      )}

      {toast && (
        <div style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: t.surfaceStrong, border: `1px solid ${t.surfaceBorder}`, backdropFilter: "blur(14px)", padding: "9px 16px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.text, whiteSpace: "nowrap", boxShadow: t.shadow, zIndex: 95 }}>
          {toast}
        </div>
      )}
    </SubPage>
  );
}

const CONNECTION_SERVICES = {
  linked_accounts: [
    { key: "twitter", label: "X (Twitter)", icon: Hash },
    { key: "spotify", label: "Spotify", icon: Radio },
    { key: "youtube", label: "YouTube", icon: Play },
  ],
  connected_apps: [
    { key: "calendar", label: "Calendar", icon: Clock },
    { key: "drive", label: "Cloud Drive", icon: Database },
    { key: "maps", label: "Maps", icon: MapPin },
  ],
};

function ConnectionsScreen({ variant, title, connections, onToggle, onBack, t }) {
  const services = CONNECTION_SERVICES[variant];
  return (
    <SubPage title={title} onBack={onBack} t={t}>
      <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
        {services.map((s, i) => {
          const Icon = s.icon;
          const isConnected = !!connections[s.key];
          return (
            <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderBottom: i < services.length - 1 ? `1px solid ${t.divider}` : "none" }}>
              <div style={{ width: 34, height: 34, borderRadius: 10, background: `${t.accent}1f`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Icon size={16} color={t.accent} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, fontWeight: 600, color: t.text }}>{s.label}</div>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim, marginTop: 1 }}>{isConnected ? "Connected" : "Not connected"}</div>
              </div>
              <button
                onClick={() => onToggle(s.key)}
                style={{
                  padding: "6px 14px",
                  borderRadius: 20,
                  border: isConnected ? `1px solid ${t.surfaceBorder}` : "none",
                  background: isConnected ? t.surface : `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
                  color: isConnected ? t.text : "#fff",
                  fontFamily: "'Inter', sans-serif",
                  fontWeight: 600,
                  fontSize: 11.5,
                  cursor: "pointer",
                }}
              >
                {isConnected ? "Disconnect" : "Connect"}
              </button>
            </div>
          );
        })}
      </div>
    </SubPage>
  );
}

function PaymentMethodsScreen({ paymentMethods, setPaymentMethods, onBack, t }) {
  const [adding, setAdding] = useState(false);
  const [number, setNumber] = useState("");
  const [expiry, setExpiry] = useState("");

  const detectBrand = (num) => {
    if (num.startsWith("4")) return "Visa";
    if (num.startsWith("5")) return "Mastercard";
    if (num.startsWith("3")) return "Amex";
    return "Card";
  };

  const addCard = () => {
    const digits = number.replace(/\D/g, "");
    if (digits.length < 4 || !expiry.trim()) return;
    setPaymentMethods((prev) => [...prev, { id: Date.now(), brand: detectBrand(digits), last4: digits.slice(-4), expiry: expiry.trim() }]);
    setNumber("");
    setExpiry("");
    setAdding(false);
  };

  const removeCard = (id) => setPaymentMethods((prev) => prev.filter((c) => c.id !== id));

  return (
    <SubPage title="Payment methods" onBack={onBack} t={t}>
      {paymentMethods.length === 0 ? (
        <StubScreen icon={CreditCard} title="No payment methods" body="Cards you add will show up here." t={t} />
      ) : (
        <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden", marginBottom: 18 }}>
          {paymentMethods.map((c, i) => (
            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderBottom: i < paymentMethods.length - 1 ? `1px solid ${t.divider}` : "none" }}>
              <div style={{ width: 34, height: 34, borderRadius: 10, background: `${t.accent}1f`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <CreditCard size={16} color={t.accent} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13.5, fontWeight: 600, color: t.text }}>{c.brand} •••• {c.last4}</div>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>Expires {c.expiry}</div>
              </div>
              <button onClick={() => removeCard(c.id)} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
                <Trash2 size={15} color={t.textDim} />
              </button>
            </div>
          ))}
        </div>
      )}

      {adding ? (
        <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, padding: 14 }}>
          <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Card number</label>
          <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="4242 4242 4242 4242" style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.bg, borderRadius: 10, padding: "9px 12px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", marginBottom: 10 }} />
          <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Expiry (MM/YY)</label>
          <input value={expiry} onChange={(e) => setExpiry(e.target.value)} placeholder="09/28" style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.bg, borderRadius: 10, padding: "9px 12px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", marginBottom: 12 }} />
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => setAdding(false)} style={{ flex: 1, padding: "11px 0", borderRadius: 12, border: `1px solid ${t.surfaceBorder}`, background: "none", color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>Cancel</button>
            <button onClick={addCard} style={{ flex: 1, padding: "11px 0", borderRadius: 12, border: "none", background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>Add card</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setAdding(true)} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "13px 0", borderRadius: 14, border: `1.5px dashed ${t.surfaceBorder}`, background: "none", color: t.accent, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}>
          <Plus size={15} /> Add payment method
        </button>
      )}
    </SubPage>
  );
}

function SubscriptionScreen({ isPremium, setIsPremium, onBack, t }) {
  const [toast, setToast] = useState("");
  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1700);
  };
  const perks = ["Ad-free browsing", "Custom profile badge", "Priority support", "Extended upload limits"];
  return (
    <SubPage title="Subscription" onBack={onBack} t={t}>
      <div style={{ background: isPremium ? `linear-gradient(135deg, ${t.accent}22, #FF3D6A22)` : t.surface, border: `1px solid ${isPremium ? t.accent : t.surfaceBorder}`, borderRadius: 16, padding: 18, marginBottom: 18 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <Crown size={20} color={isPremium ? t.accent : t.textDim} />
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>{isPremium ? "Converse Premium" : "Free plan"}</span>
        </div>
        <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim, marginBottom: 14, lineHeight: 1.5 }}>
          {isPremium ? "You're on Premium — thanks for supporting Converse." : "Upgrade to unlock premium perks."}
        </div>
        {perks.map((p) => (
          <div key={p} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <CheckCircle2 size={14} color={isPremium ? t.accent : t.textDim} />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: isPremium ? t.text : t.textDim }}>{p}</span>
          </div>
        ))}
        <button
          onClick={() => { setIsPremium((v) => !v); showToast(isPremium ? "Downgraded to Free" : "Upgraded to Premium (demo)"); }}
          style={{
            width: "100%",
            marginTop: 14,
            padding: "12px 0",
            borderRadius: 14,
            cursor: "pointer",
            background: isPremium ? t.surface : `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
            color: isPremium ? t.text : "#fff",
            fontFamily: "'Inter', sans-serif",
            fontWeight: 700,
            fontSize: 13.5,
            border: isPremium ? `1px solid ${t.surfaceBorder}` : "none",
          }}
        >
          {isPremium ? "Cancel Premium" : "Upgrade to Premium"}
        </button>
      </div>

      {toast && (
        <div style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: t.surfaceStrong, border: `1px solid ${t.surfaceBorder}`, backdropFilter: "blur(14px)", padding: "9px 16px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.text, whiteSpace: "nowrap", boxShadow: t.shadow, zIndex: 95 }}>
          {toast}
        </div>
      )}
    </SubPage>
  );
}

function VerificationScreen({ onBack, t }) {
  const [verification, setVerification] = useState(null);
  const [applications, setApplications] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [adminFilter, setAdminFilter] = useState("pending");
  const [kind, setKind] = useState("identity");
  const [applicantName, setApplicantName] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [website, setWebsite] = useState("");
  const [statement, setStatement] = useState("");
  const [reviewNotes, setReviewNotes] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = async (statusFilter = adminFilter) => {
    const status = await apiRequest("/api/verification");
    setVerification(status);
    if (status.isAdmin) {
      const [result, paid] = await Promise.all([
        apiRequest(`/api/admin/verifications?status=${encodeURIComponent(statusFilter)}`),
        apiRequest("/api/admin/verifications/subscriptions"),
      ]);
      setApplications(result.applications || []);
      setSubscriptions(paid.subscriptions || []);
    }
  };

  useEffect(() => {
    refresh().catch((requestError) => setError(requestError.message));
  }, []);

  const submitApplication = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiRequest("/api/verification/applications", {
        method: "POST",
        body: JSON.stringify({ kind, applicantName, organizationName, website, statement }),
      });
      setApplicantName("");
      setOrganizationName("");
      setWebsite("");
      setStatement("");
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const beginPaidVerification = async () => {
    setBusy(true);
    setError("");
    try {
      const checkout = await apiRequest("/api/verification/checkout", { method: "POST", body: JSON.stringify({}) });
      window.location.assign(checkout.authorizationUrl);
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  };

  const cancelPaidVerification = async () => {
    setBusy(true);
    setError("");
    try {
      await apiRequest("/api/verification/subscription/cancel", { method: "POST", body: JSON.stringify({}) });
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const reviewApplication = async (application, status) => {
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/admin/verifications/${application.id}/review`, {
        method: "POST",
        body: JSON.stringify({ status, notes: reviewNotes[application.id] || "" }),
      });
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const revokeVerification = async (userId, kind) => {
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/admin/verifications/users/${encodeURIComponent(userId)}/revoke`, {
        method: "POST",
        body: JSON.stringify({ kind, notes: reviewNotes[userId] || "" }),
      });
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const changeAdminFilter = async (event) => {
    const nextFilter = event.target.value;
    setAdminFilter(nextFilter);
    setBusy(true);
    setError("");
    try {
      await refresh(nextFilter);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const price = verification?.paidVerification?.amountMinor;
  const currency = verification?.paidVerification?.currency || "NGN";
  const formatPrice = (amount) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount / 100);

  return (
    <SubPage title="Verification" onBack={onBack} t={t}>
      <div style={{ display: "grid", gap: 14, paddingBottom: 24 }}>
        {error && <div role="alert" style={{ color: "#ff7777", font: "12px Inter, sans-serif" }}>{error}</div>}
        <div style={{ padding: 16, borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
          <div style={{ font: "700 15px Inter, sans-serif", color: t.text }}>Your verification</div>
          <p style={{ margin: "8px 0 0", font: "12px/1.5 Inter, sans-serif", color: t.textDim }}>
            {verification?.badge ? `Current badge: ${verification.badge}.` : "No verification badge is active. Badges are granted only after payment confirmation or moderator approval."}
          </p>
          {verification?.payment?.status === "failed" && (
            <p role="alert" style={{ margin: "8px 0 0", font: "12px/1.5 Inter, sans-serif", color: "#ff7777" }}>
              Paystack did not complete the last payment. No badge was granted; you can retry checkout.
            </p>
          )}
          {verification?.payment?.status === "refunded" && (
            <p role="status" style={{ margin: "8px 0 0", font: "12px/1.5 Inter, sans-serif", color: t.textDim }}>
              The last verification payment was refunded, so its paid badge is no longer active.
            </p>
          )}
          {verification?.subscription?.renewalFailedAt && (
            <p role="alert" style={{ margin: "8px 0 0", font: "12px/1.5 Inter, sans-serif", color: "#ff7777" }}>
              An automatic renewal payment failed. Your badge remains active through the paid-through date; check your Paystack billing details.
            </p>
          )}
          {verification?.subscription && (
            <p style={{ font: "12px/1.5 Inter, sans-serif", color: t.textDim }}>
              Subscription: {verification.subscription.cancelAtPeriodEnd ? "cancels at period end" : verification.subscription.status} · paid through {new Date(verification.subscription.expiresAt).toLocaleDateString()}
            </p>
          )}
          {verification?.paidVerification?.configured ? (
            <>
              <p style={{ margin: "10px 0", font: "12px/1.5 Inter, sans-serif", color: t.textDim }}>
                {formatPrice(price)} per month, billed automatically by Paystack. The blue badge identifies a paid subscriber; it does not independently verify identity. Cancellation stops future renewal while keeping the badge active through the paid period.
              </p>
              <button disabled={busy} onClick={beginPaidVerification} style={{ border: 0, borderRadius: 9, padding: "9px 12px", background: t.accent, color: "#fff", font: "600 12px Inter, sans-serif", cursor: "pointer", opacity: busy ? 0.6 : 1 }}>
                {busy ? "Working…" : "Start monthly subscription"}
              </button>
            </>
          ) : (
            <p style={{ margin: "10px 0 0", font: "12px/1.5 Inter, sans-serif", color: t.textDim }}>Paid verification is unavailable until the platform configures Paystack, its callback URL, a monthly plan code, and matching pricing.</p>
          )}
          {verification?.subscription?.status === "active" && !verification.subscription.cancelAtPeriodEnd && (
            <button disabled={busy} onClick={cancelPaidVerification} style={{ marginLeft: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 9, padding: "8px 11px", background: "transparent", color: t.text, font: "600 11px Inter, sans-serif", cursor: "pointer" }}>
              Cancel renewal
            </button>
          )}
        </div>

        <form onSubmit={submitApplication} style={{ padding: 16, borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
          <div style={{ font: "700 14px Inter, sans-serif", color: t.text }}>Identity or business review</div>
          <p style={{ margin: "7px 0 12px", font: "12px/1.5 Inter, sans-serif", color: t.textDim }}>
            Applications are private and reviewed by an authorized moderator. Do not upload identity documents here; this workflow stores only the details below.
          </p>
          <select value={kind} onChange={(event) => setKind(event.target.value)} style={{ width: "100%", marginBottom: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text }}>
            <option value="identity">Identity verification</option>
            <option value="business">Business verification</option>
          </select>
          <input required maxLength={120} value={applicantName} onChange={(event) => setApplicantName(event.target.value)} placeholder="Applicant's legal name" style={{ width: "100%", marginBottom: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text }} />
          {kind === "business" && (
            <>
              <input required maxLength={160} value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} placeholder="Business or organization name" style={{ width: "100%", marginBottom: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text }} />
              <input type="url" value={website} onChange={(event) => setWebsite(event.target.value)} placeholder="Public HTTPS website (optional)" style={{ width: "100%", marginBottom: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text }} />
            </>
          )}
          <textarea maxLength={2000} value={statement} onChange={(event) => setStatement(event.target.value)} placeholder="Explain why this account qualifies" rows={3} style={{ width: "100%", resize: "vertical", border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text, font: "12px Inter, sans-serif" }} />
          <button disabled={busy} type="submit" style={{ marginTop: 9, border: 0, borderRadius: 9, padding: "9px 12px", background: t.accent, color: "#fff", font: "600 12px Inter, sans-serif", cursor: "pointer" }}>{busy ? "Submitting…" : "Submit for review"}</button>
          {(verification?.applications || []).map((application) => (
            <div key={application.id} style={{ paddingTop: 9, marginTop: 9, borderTop: `1px solid ${t.divider}`, font: "11px/1.5 Inter, sans-serif", color: t.textDim }}>
              {application.kind} · {application.status}{application.reviewNotes ? ` · ${application.reviewNotes}` : ""}
            </div>
          ))}
        </form>

        {verification?.isAdmin && (
          <div style={{ padding: 16, borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
            <div style={{ font: "700 14px Inter, sans-serif", color: t.text }}>Verification review queue</div>
            <select value={adminFilter} onChange={changeAdminFilter} style={{ marginTop: 8, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 8, background: t.bg, color: t.text }}>
              {["pending", "approved", "rejected", "suspended", "revoked"].map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
            {applications.map((application) => (
              <div key={application.id} style={{ paddingTop: 11, marginTop: 11, borderTop: `1px solid ${t.divider}` }}>
                <div style={{ font: "600 12px Inter, sans-serif", color: t.text }}>@{application.username} · {application.kind}</div>
                <div style={{ marginTop: 4, font: "11px/1.5 Inter, sans-serif", color: t.textDim }}>{application.applicantName}{application.organizationName ? ` · ${application.organizationName}` : ""}{application.website ? ` · ${application.website}` : ""}<br />{application.statement || "No statement supplied."}</div>
                <input value={reviewNotes[application.id] || ""} onChange={(event) => setReviewNotes((current) => ({ ...current, [application.id]: event.target.value }))} placeholder="Review notes" maxLength={2000} style={{ width: "100%", marginTop: 7, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 8, background: t.bg, color: t.text }} />
                <div style={{ display: "flex", gap: 7, marginTop: 7 }}>
                  {application.status === "pending" ? (
                    <>
                      <button disabled={busy} onClick={() => reviewApplication(application, "approved")} style={{ border: 0, borderRadius: 8, padding: "7px 9px", background: "#238b67", color: "#fff", font: "600 10px Inter, sans-serif" }}>Approve after checks</button>
                      <button disabled={busy} onClick={() => reviewApplication(application, "rejected")} style={{ border: "1px solid #d85656", borderRadius: 8, padding: "7px 9px", background: "transparent", color: "#d85656", font: "600 10px Inter, sans-serif" }}>Reject</button>
                    </>
                  ) : application.status === "approved" ? (
                    <button disabled={busy} onClick={() => reviewApplication(application, "suspended")} style={{ border: "1px solid #d85656", borderRadius: 8, padding: "7px 9px", background: "transparent", color: "#d85656", font: "600 10px Inter, sans-serif" }}>Suspend</button>
                  ) : application.status === "suspended" ? (
                    <button disabled={busy} onClick={() => reviewApplication(application, "revoked")} style={{ border: "1px solid #d85656", borderRadius: 8, padding: "7px 9px", background: "transparent", color: "#d85656", font: "600 10px Inter, sans-serif" }}>Revoke</button>
                  ) : null}
                </div>
              </div>
            ))}
            {applications.length === 0 && <div style={{ marginTop: 8, font: "12px Inter, sans-serif", color: t.textDim }}>No {adminFilter} applications.</div>}
            <div style={{ marginTop: 16, font: "700 12px Inter, sans-serif", color: t.text }}>Paid verification passes</div>
            {subscriptions.map((subscription) => (
              <div key={subscription.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, paddingTop: 8, marginTop: 8, borderTop: `1px solid ${t.divider}` }}>
                <div style={{ font: "11px/1.5 Inter, sans-serif", color: t.textDim }}>@{subscription.username} · {subscription.status} · expires {new Date(subscription.expiresAt).toLocaleDateString()}</div>
                {subscription.active && <button disabled={busy} onClick={() => revokeVerification(subscription.userId, "paid")} style={{ border: "1px solid #d85656", borderRadius: 8, padding: "6px 8px", background: "transparent", color: "#d85656", font: "600 10px Inter, sans-serif" }}>Revoke</button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </SubPage>
  );
}

function PromotionScreen({ posts, profile, onBack, t }) {
  const [config, setConfig] = useState(null);
  const [configDraft, setConfigDraft] = useState(null);
  const [campaigns, setCampaigns] = useState([]);
  const [adminCampaigns, setAdminCampaigns] = useState([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [selectedPost, setSelectedPost] = useState("");
  const [budgetMinor, setBudgetMinor] = useState("");
  const [durationDays, setDurationDays] = useState(1);
  const [audience, setAudience] = useState("everyone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ownPosts = posts.filter((post) => post.user === profile.username && post.media?.length);

  const refresh = async () => {
    const [pricing, owned] = await Promise.all([
      apiRequest("/api/promotions/config"),
      apiRequest("/api/promotions/campaigns"),
    ]);
    setConfig(pricing);
    setConfigDraft({
      minBudgetMinor: String(pricing.minBudgetMinor),
      maxBudgetMinor: String(pricing.maxBudgetMinor),
      costPerThousandImpressionsMinor: String(pricing.costPerThousandImpressionsMinor),
      taxBasisPoints: String(pricing.taxBasisPoints),
      currency: pricing.currency,
      durationsDays: pricing.durationsDays.join(","),
      targetingOptions: pricing.targetingOptions.join(","),
    });
    setCampaigns(owned.campaigns || []);
    const status = await apiRequest("/api/verification");
    setIsAdmin(status.isAdmin);
    if (status.isAdmin) {
      const result = await apiRequest("/api/admin/promotions/campaigns");
      setAdminCampaigns(result.campaigns || []);
    }
  };

  useEffect(() => {
    refresh().catch((requestError) => setError(requestError.message));
  }, []);

  const formatMinor = (amount) => new Intl.NumberFormat(undefined, { style: "currency", currency: config?.currency || "NGN" }).format((Number(amount) || 0) / 100);
  const budget = Number(budgetMinor);
  const estimatedImpressions = config && Number.isSafeInteger(budget) && budget > 0
    ? Math.floor(budget * 1000 / config.costPerThousandImpressionsMinor)
    : 0;

  const createCampaign = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest("/api/promotions/campaigns", {
        method: "POST",
        body: JSON.stringify({
          postId: selectedPost,
          budgetMinor: budget,
          durationDays: Number(durationDays),
          audience,
          idempotencyKey: `promote_${window.crypto.randomUUID().replaceAll("-", "")}`,
        }),
      });
      if (!result.authorizationUrl) throw new Error("The payment provider did not return a checkout URL.");
      window.location.assign(result.authorizationUrl);
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  };

  const stopCampaign = async (campaignId) => {
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/promotions/campaigns/${campaignId}/cancel`, { method: "POST", body: JSON.stringify({}) });
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const reviewCampaign = async (campaignId, status) => {
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/admin/promotions/campaigns/${campaignId}/review`, {
        method: "POST",
        body: JSON.stringify({ status, reason: status === "rejected" ? "Campaign did not meet promotion requirements." : "" }),
      });
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const savePromotionConfig = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiRequest("/api/admin/promotions/config", {
        method: "PUT",
        body: JSON.stringify({
          ...configDraft,
          minBudgetMinor: Number(configDraft.minBudgetMinor),
          maxBudgetMinor: Number(configDraft.maxBudgetMinor),
          costPerThousandImpressionsMinor: Number(configDraft.costPerThousandImpressionsMinor),
          taxBasisPoints: Number(configDraft.taxBasisPoints),
          durationsDays: configDraft.durationsDays.split(",").map((value) => Number(value.trim())),
          targetingOptions: configDraft.targetingOptions.split(",").map((value) => value.trim()).filter(Boolean),
        }),
      });
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SubPage title="Promote content" onBack={onBack} t={t}>
      <div style={{ display: "grid", gap: 14, paddingBottom: 24 }}>
        {error && <div role="alert" style={{ color: "#ff7777", font: "12px Inter, sans-serif" }}>{error}</div>}
        <div style={{ padding: 14, borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface, font: "12px/1.5 Inter, sans-serif", color: t.textDim }}>
          Paid distribution is labeled Sponsored. Paid impressions and views are reported separately and never added to organic metrics. Campaigns are subject to moderator review, privacy settings, blocks, and content rules.
        </div>
        <form onSubmit={createCampaign} style={{ padding: 15, borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
          <div style={{ font: "700 14px Inter, sans-serif", color: t.text }}>Create a promotion</div>
          <select required value={selectedPost} onChange={(event) => setSelectedPost(event.target.value)} style={{ width: "100%", marginTop: 10, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text }}>
            <option value="">Choose your photo, carousel, or video</option>
            {ownPosts.map((post) => <option key={post.id} value={post.id}>{post.caption || `${post.type} · ${post.id}`}</option>)}
          </select>
          <label style={{ display: "block", marginTop: 10, font: "11px Inter, sans-serif", color: t.textDim }}>Budget in minor currency units ({config?.currency || "NGN"})</label>
          <input required type="number" min={config?.minBudgetMinor || 1} max={config?.maxBudgetMinor || 100000000} step="1" value={budgetMinor} onChange={(event) => setBudgetMinor(event.target.value)} placeholder={config ? `${config.minBudgetMinor}–${config.maxBudgetMinor}` : "Loading budget settings"} style={{ width: "100%", marginTop: 5, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text }} />
          <div style={{ marginTop: 5, font: "11px Inter, sans-serif", color: t.textDim }}>Minimum {config ? formatMinor(config.minBudgetMinor) : "—"} · maximum {config ? formatMinor(config.maxBudgetMinor) : "—"}</div>
          <select value={durationDays} onChange={(event) => setDurationDays(Number(event.target.value))} style={{ width: "100%", marginTop: 9, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text }}>
            {(config?.durationsDays || [1]).map((days) => <option key={days} value={days}>{days} {days === 1 ? "day" : "days"}</option>)}
          </select>
          <select value={audience} onChange={(event) => setAudience(event.target.value)} style={{ width: "100%", marginTop: 9, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 9, background: t.bg, color: t.text }}>
            {(config?.targetingOptions || ["everyone"]).map((option) => <option key={option} value={option}>{option === "followers" ? "Your followers" : "Everyone eligible"}</option>)}
          </select>
          {config && budget > 0 && (
            <p style={{ font: "11px/1.5 Inter, sans-serif", color: t.textDim }}>
              Approximate reach: {estimatedImpressions.toLocaleString()} impressions · estimated tax {formatMinor(Math.ceil(budget * config.taxBasisPoints / 10000))} · total due {formatMinor(budget + Math.ceil(budget * config.taxBasisPoints / 10000))}. Estimates are not guaranteed.
            </p>
          )}
          <button disabled={busy || !config?.paymentConfigured || ownPosts.length === 0} type="submit" style={{ marginTop: 9, border: 0, borderRadius: 9, padding: "9px 12px", background: t.accent, color: "#fff", font: "600 12px Inter, sans-serif", cursor: "pointer", opacity: busy || !config?.paymentConfigured || ownPosts.length === 0 ? 0.55 : 1 }}>
            {busy ? "Working…" : "Review price and continue to checkout"}
          </button>
          {config && !config.paymentConfigured && <div role="status" style={{ marginTop: 7, font: "11px/1.5 Inter, sans-serif", color: t.textDim }}>Payment setup is incomplete; campaigns cannot be charged or activated.</div>}
          {ownPosts.length === 0 && <div style={{ marginTop: 7, font: "11px Inter, sans-serif", color: t.textDim }}>Publish a photo, carousel, or video post before promoting it.</div>}
        </form>
        <div style={{ padding: 15, borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
          <div style={{ font: "700 14px Inter, sans-serif", color: t.text }}>Your campaigns and analytics</div>
          {campaigns.map((campaign) => (
            <div key={campaign.id} style={{ paddingTop: 10, marginTop: 10, borderTop: `1px solid ${t.divider}`, font: "11px/1.6 Inter, sans-serif", color: t.textDim }}>
              <b style={{ color: t.text }}>{campaign.title}</b> · {campaign.status}<br />
              Organic views {campaign.organicViews} · paid views {campaign.paidViews} · total views {campaign.totalViews} · impressions {campaign.impressions} · organic likes {campaign.organicLikes} · comments {campaign.organicComments}<br />
              Total charged {formatMinor(campaign.totalPaidMinor)} · spent {formatMinor(campaign.spentMinor)} · remaining campaign budget {formatMinor(campaign.remainingBudgetMinor)}
              {campaign.refundStatus && campaign.refundStatus !== "none" && <><br />Refund: {campaign.refundStatus}</>}
              {["active", "pending_review", "approved"].includes(campaign.status) && <button disabled={busy} onClick={() => stopCampaign(campaign.id)} style={{ display: "block", marginTop: 5, border: `1px solid ${t.surfaceBorder}`, borderRadius: 7, padding: "5px 8px", background: "transparent", color: t.text, font: "600 10px Inter, sans-serif" }}>Stop campaign</button>}
            </div>
          ))}
          {campaigns.length === 0 && <div style={{ marginTop: 7, font: "11px Inter, sans-serif", color: t.textDim }}>No campaigns yet.</div>}
        </div>
        {isAdmin && (
          <div style={{ padding: 15, borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
            <form onSubmit={savePromotionConfig}>
              <div style={{ font: "700 14px Inter, sans-serif", color: t.text }}>Promotion pricing and audience settings</div>
              {configDraft && [
                ["minBudgetMinor", "Minimum budget (minor units)"],
                ["maxBudgetMinor", "Maximum budget (minor units)"],
                ["costPerThousandImpressionsMinor", "Cost per 1,000 impressions (minor units)"],
                ["taxBasisPoints", "Tax / fee basis points"],
                ["currency", "ISO currency"],
                ["durationsDays", "Durations in days (comma separated)"],
                ["targetingOptions", "Targeting options (everyone, followers)"],
              ].map(([key, label]) => (
                <label key={key} style={{ display: "block", marginTop: 7, font: "10px Inter, sans-serif", color: t.textDim }}>
                  {label}
                  <input value={configDraft[key]} onChange={(event) => setConfigDraft((current) => ({ ...current, [key]: event.target.value }))} style={{ width: "100%", marginTop: 3, border: `1px solid ${t.surfaceBorder}`, borderRadius: 7, padding: 7, background: t.bg, color: t.text }} />
                </label>
              ))}
              <button disabled={busy || !configDraft} type="submit" style={{ marginTop: 8, border: 0, borderRadius: 7, padding: "7px 9px", background: t.accent, color: "#fff", font: "600 10px Inter, sans-serif" }}>Save pricing settings</button>
            </form>
            <div style={{ height: 1, background: t.divider, margin: "14px 0" }} />
            <div style={{ font: "700 14px Inter, sans-serif", color: t.text }}>Campaign review queue</div>
            {adminCampaigns.filter((campaign) => campaign.status === "pending_review").map((campaign) => (
              <div key={campaign.id} style={{ paddingTop: 10, marginTop: 10, borderTop: `1px solid ${t.divider}`, font: "11px/1.5 Inter, sans-serif", color: t.textDim }}>
                @{campaign.username} · {campaign.title} · {formatMinor(campaign.totalPaidMinor)}
                <div style={{ display: "flex", gap: 7, marginTop: 6 }}>
                  <button disabled={busy} onClick={() => reviewCampaign(campaign.id, "approved")} style={{ border: 0, borderRadius: 7, padding: "6px 8px", background: "#238b67", color: "#fff", font: "600 10px Inter, sans-serif" }}>Approve</button>
                  <button disabled={busy} onClick={() => reviewCampaign(campaign.id, "rejected")} style={{ border: "1px solid #d85656", borderRadius: 7, padding: "6px 8px", background: "transparent", color: "#d85656", font: "600 10px Inter, sans-serif" }}>Reject</button>
                </div>
              </div>
            ))}
            {adminCampaigns.filter((campaign) => campaign.status === "pending_review").length === 0 && <div style={{ marginTop: 7, font: "11px Inter, sans-serif", color: t.textDim }}>No paid campaigns awaiting review.</div>}
            {adminCampaigns.filter((campaign) => campaign.status === "rejected" || campaign.refundStatus === "failed").map((campaign) => (
              <div key={campaign.id} style={{ marginTop: 8, font: "11px/1.5 Inter, sans-serif", color: t.textDim }}>
                @{campaign.username} · {campaign.status} · refund {campaign.refundStatus || "none"}
                {campaign.refundStatus === "failed" && <div role="alert" style={{ color: "#d85656" }}>Refund failed; reconcile this payment in the Paystack dashboard.</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </SubPage>
  );
}

function FollowRequestsScreen({ onBack, t }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = async () => {
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest("/api/users/me/follow-requests");
      setRequests(result.requests.map(personFromApi));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const respond = async (userId, action) => {
    setError("");
    try {
      const path = `/api/users/me/follow-requests/${userId}`;
      await apiRequest(action === "accept" ? `${path}/accept` : path, {
        method: action === "accept" ? "POST" : "DELETE",
      });
      setRequests((current) => current.filter((request) => request.id !== userId));
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  return (
    <SubPage title="Follow requests" onBack={onBack} t={t}>
      <div style={{ display: "grid", gap: 12, paddingBottom: 24 }}>
        {error && <div role="alert" style={{ color: "#ff7777", font: "12px Inter, sans-serif" }}>{error}</div>}
        {loading && <div style={{ color: t.textDim, font: "12px Inter, sans-serif" }}>Loading requests…</div>}
        {!loading && requests.map((request) => (
          <div key={request.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: 12, borderRadius: 12, border: `1px solid ${t.surfaceBorder}`, background: t.surface }}>
            <Avatar initials={request.initials} grad={request.grad} image={request.avatarImage} size={40} t={t} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: t.text, font: "600 12px Inter, sans-serif" }}>{request.username}</div>
              <div style={{ color: t.textDim, font: "11px Inter, sans-serif" }}>{request.name} requested to follow you</div>
            </div>
            <button onClick={() => respond(request.id, "reject")} style={{ border: `1px solid ${t.surfaceBorder}`, borderRadius: 16, padding: "6px 9px", background: "transparent", color: t.text, font: "600 10px Inter, sans-serif" }}>Delete</button>
            <button onClick={() => respond(request.id, "accept")} style={{ border: 0, borderRadius: 16, padding: "6px 9px", background: t.accent, color: "#fff", font: "600 10px Inter, sans-serif" }}>Accept</button>
          </div>
        ))}
        {!loading && requests.length === 0 && !error && <div style={{ color: t.textDim, font: "12px Inter, sans-serif" }}>No pending follow requests.</div>}
      </div>
    </SubPage>
  );
}

function SettingsScreen({
  t, theme, themeMode, setThemeMode, twoFA, setTwoFA, profile, onViewProfile, onBack, onLogout, onDeactivate, onDelete,
  chats, onUpdateChat, appSettings, updateAppSettings, reduceMotion, setReduceMotion, largerText, setLargerText, language, setLanguage,
  otherAccounts, onSwitchAccount, onAddAccount, connections, onToggleConnection, paymentMethods, setPaymentMethods, isPremium, setIsPremium, onOpenCreator, posts,
}) {
  const [toast, setToast] = useState("");
  const [confirmAction, setConfirmAction] = useState(null); // 'logout' | 'deactivate' | 'delete'
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [subScreen, setSubScreen] = useState(null);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1700);
  };

  const NAVIGATE_TO_PROFILE = ["account_info", "profile_settings", "username", "email", "phone"];
  const SUB_SCREEN_KEYS = [
    "password", "login_activity", "account_status", "blocked", "muted", "restricted", "activity_log",
    "notifications", "messaging", "tag_mention", "comment_controls", "story_settings", "reels_settings",
    "content_prefs", "language", "accessibility", "data_usage", "security_settings", "privacy_settings",
    "audience_visibility", "follow_requests", "e2e", "help_center", "guidelines", "terms", "privacy_policy", "about", "report_problem",
    "theme", "switch_account", "linked_accounts", "connected_apps", "ad_prefs", "personalization", "location",
    "payment_methods", "subscription", "verification", "promotions", "creator_tools", "download_data", "data_privacy",
  ];
  const SUB_SCREEN_ALIASES = { download_data: "data_usage" };

  const handleRow = (item) => {
    if (item.kind === "toggle2fa") return;
    if (item.key === "creator_tools") return onOpenCreator();
    if (NAVIGATE_TO_PROFILE.includes(item.key)) return onViewProfile();
    if (SUB_SCREEN_KEYS.includes(item.key)) return setSubScreen(SUB_SCREEN_ALIASES[item.key] || item.key);
    showToast(`${item.label} isn't available in this prototype yet`);
  };

  if (subScreen === "password") return <PasswordScreen onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "follow_requests") return <FollowRequestsScreen onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "verification") return <VerificationScreen onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "promotions") return <PromotionScreen posts={posts} profile={profile} onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "report_problem") return <ReportProblemScreen onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "language") return <LanguageScreen language={language} onSelect={(l) => { setLanguage(l); setSubScreen(null); }} onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "accessibility") return <AccessibilityScreen reduceMotion={reduceMotion} setReduceMotion={setReduceMotion} largerText={largerText} setLargerText={setLargerText} onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "data_usage") return <DataUsageScreen profile={profile} chats={chats} onBack={() => setSubScreen(null)} t={t} />;

  if (subScreen === "blocked") return <AccountListScreen title="Blocked accounts" icon={Ban} emptyText="Accounts you block will show up here." chats={chats} flag="blocked" unsetLabel="Unblock" onUnset={(id) => onUpdateChat(id, { blocked: false })} onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "muted") return <AccountListScreen title="Muted accounts" icon={VolumeX} emptyText="Accounts you mute will show up here." chats={chats} flag="muted" unsetLabel="Unmute" onUnset={(id) => onUpdateChat(id, { muted: false })} onBack={() => setSubScreen(null)} t={t} />;
  if (subScreen === "restricted") return <AccountListScreen title="Restricted accounts" icon={UserX} emptyText="Accounts you restrict will show up here." chats={chats} flag="restricted" unsetLabel="Unrestrict" onUnset={(id) => onUpdateChat(id, { restricted: false })} onBack={() => setSubScreen(null)} t={t} />;

  if (subScreen === "login_activity") {
    return (
      <InfoListScreen
        title="Login activity"
        onBack={() => setSubScreen(null)}
        t={t}
        rows={[
          { icon: ShieldCheck, title: "This device", subtitle: "Active now · current session", tag: "This device" },
          { icon: ShieldCheck, title: "iPhone · Lagos, NG", subtitle: "Signed in 2 days ago" },
          { icon: ShieldCheck, title: "Chrome on Windows", subtitle: "Signed in 6 days ago" },
        ]}
      />
    );
  }
  if (subScreen === "activity_log") {
    return (
      <InfoListScreen
        title="Activity log"
        onBack={() => setSubScreen(null)}
        t={t}
        rows={[
          { icon: RefreshCcw, title: "Signed in", subtitle: "Today, 9:02 AM" },
          { icon: RefreshCcw, title: "Updated profile", subtitle: "Yesterday, 6:14 PM" },
          { icon: RefreshCcw, title: "Changed password", subtitle: "2 weeks ago" },
        ]}
      />
    );
  }
  if (subScreen === "account_status") {
    return (
      <InfoPage
        title="Account status"
        onBack={() => setSubScreen(null)}
        t={t}
        paragraphs={[
          "Your account is in good standing. No restrictions, strikes, or pending reviews.",
          `Member since June 2026 · Verification: ${profile.verified ? "Verified" : "Not verified"}.`,
        ]}
      />
    );
  }
  if (subScreen === "security_settings") {
    return (
      <InfoPage
        title="Security settings"
        onBack={() => setSubScreen(null)}
        t={t}
        paragraphs={[
          `Two-factor authentication is currently ${twoFA ? "on" : "off"}. Turn it on from Account settings for an extra layer of protection.`,
          "Manage your password and review recent sign-ins from Password and Login activity in Account settings.",
        ]}
      />
    );
  }
  if (subScreen === "e2e") {
    return (
      <InfoPage
        title="End-to-end encryption"
        onBack={() => setSubScreen(null)}
        t={t}
        paragraphs={[
          "Personal messages are designed to be end-to-end encrypted, meaning only you and the person you're messaging can read them.",
          "Group chats and live comments are not end-to-end encrypted in this build.",
        ]}
      />
    );
  }
  if (subScreen === "help_center") return <InfoPage title="Help Center" onBack={() => setSubScreen(null)} t={t} paragraphs={["Search common questions about your account, messaging, privacy, and safety.", "Can't find what you need? Use Report a problem to reach the team directly."]} />;
  if (subScreen === "guidelines") return <InfoPage title="Community guidelines" onBack={() => setSubScreen(null)} t={t} paragraphs={["Be respectful. No harassment, hate speech, or targeted abuse.", "No spam, scams, or attempts to mislead other people.", "Keep sexual content, graphic violence, and illegal activity off the platform."]} />;
  if (subScreen === "terms") return <InfoPage title="Terms of Service — draft" onBack={() => setSubScreen(null)} t={t} paragraphs={[
    "These draft terms are not a final agreement and have not been reviewed for the laws that apply to Converse. The service must not be opened to the public until the operator publishes complete, legally reviewed terms identifying the service operator, applicable law, user rights, moderation and appeal process, and contact details.",
    "Converse supports user accounts and user-submitted content. You are responsible for content you submit and must have the rights and permissions needed to share it. Do not use the service for unlawful activity, harassment, scams, or content that violates the Community Guidelines.",
    "Some features send prompts or content to external providers when enabled, and optional AI, payment, streaming, and other provider features may be unavailable or incur charges. Their use is subject to the relevant provider's terms. No draft here promises uninterrupted service, a particular AI result, creator earnings, or availability of a provider-dependent feature.",
  ]} />;
  if (subScreen === "privacy_policy") return <InfoPage title="Privacy Notice — draft" onBack={() => setSubScreen(null)} t={t} paragraphs={[
    "This is a factual draft, not a complete or legally reviewed privacy policy. Converse sends data to its server and stores account and service data; it does not store everything only in the current browser session. The operator must publish a complete privacy policy and contact details before inviting the public.",
    "Depending on how you use Converse, stored data can include account identifiers and profile details, password hashes and session records, posts and media, likes and comments, follows, messages and attachments, Martin AI conversation history, settings, and creator or payment-related records. In production, application data uses the configured PostgreSQL service and uploaded media may use Supabase Storage. Development installations may use local SQLite.",
    "Content visibility depends on the feature and your settings. Public profiles and posts may be visible to other users; private-account settings restrict some profile content. Direct and group messages are stored by the service and are not end-to-end encrypted. Do not submit sensitive information you would not want processed by the service.",
    "When the corresponding feature is configured and used, prompts may be sent to Groq for Martin AI chat, to OpenAI or Cloudflare for image generation, and to Replicate for video generation. Google or Apple may process sign-in requests; Supabase and Upstash provide configured storage, database, or rate-limit services; LiveKit and Paystack may process live-streaming or payment operations. Those providers process data under their own terms and policies.",
    "Account deletion removes account access and certain associated content, but some financial, payout, moderation, or audit records may be retained or anonymized as described in the service implementation. The operator must document retention periods, legal bases, applicable user rights, international transfers, and a working privacy contact before public launch. No complete retention schedule or jurisdiction-specific rights process is stated in this draft.",
  ]} />;
  if (subScreen === "about") return <InfoPage title="About" onBack={() => setSubScreen(null)} t={t} paragraphs={["Converse — talk freely, connect deeply.", "This build is an interactive product prototype."]} />;

  if (subScreen === "notifications") {
    return (
      <ToggleGroupScreen
        title="Notification settings"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "notif_likes", label: "Likes", desc: "When someone likes your post" },
          { key: "notif_comments", label: "Comments", desc: "When someone comments on your post" },
          { key: "notif_follows", label: "New followers", desc: "When someone follows you" },
          { key: "notif_messages", label: "Messages", desc: "New chat messages" },
          { key: "notif_live", label: "Live videos", desc: "When people you follow go live" },
        ]}
      />
    );
  }
  if (subScreen === "messaging") {
    return (
      <ToggleGroupScreen
        title="Messaging settings"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "msg_read_receipts", label: "Read receipts", desc: "Let people see when you've read their messages" },
          { key: "msg_online_status", label: "Show online status", desc: "Let people see when you're active" },
          { key: "msg_requests", label: "Allow message requests", desc: "Receive messages from people you don't follow" },
        ]}
      />
    );
  }
  if (subScreen === "tag_mention") {
    return (
      <ToggleGroupScreen
        title="Tag and mention controls"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "allow_tags", label: "Allow tags", desc: "Let others tag you in posts and photos" },
          { key: "allow_mentions", label: "Allow mentions", desc: "Let others @mention you" },
        ]}
      />
    );
  }
  if (subScreen === "comment_controls") {
    return (
      <ToggleGroupScreen
        title="Comment controls"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "comments_everyone", label: "Allow comments from everyone", desc: "Turn off to limit comments to followers" },
          { key: "hide_offensive_comments", label: "Hide offensive comments", desc: "Automatically filter likely offensive comments" },
        ]}
      />
    );
  }
  if (subScreen === "story_settings") {
    return (
      <ToggleGroupScreen
        title="Story settings"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "story_replies", label: "Allow story replies", desc: "Let people reply to your stories" },
          { key: "story_sharing", label: "Allow sharing", desc: "Let people share your stories to their own" },
          { key: "story_save", label: "Save to archive", desc: "Automatically save stories after they expire" },
        ]}
      />
    );
  }
  if (subScreen === "reels_settings") {
    return (
      <ToggleGroupScreen
        title="Reels / video settings"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "reels_autoplay", label: "Autoplay", desc: "Automatically play videos as you scroll" },
          { key: "reels_data_saver", label: "Data saver", desc: "Turn off video autoplay and reduce photo upload sizes. Video playback quality still depends on the original upload." },
        ]}
      />
    );
  }
  if (subScreen === "content_prefs") {
    return (
      <ToggleGroupScreen
        title="Content preferences"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "content_sensitive", label: "Show sensitive content", desc: "Allow content that may not be suitable for everyone" },
          { key: "content_reduce_similar", label: "Reduce similar content", desc: "See more variety in your feed" },
        ]}
      />
    );
  }
  if (subScreen === "privacy_settings" || subScreen === "audience_visibility") {
    return (
      <ToggleGroupScreen
        title={subScreen === "privacy_settings" ? "Privacy settings" : "Audience and visibility"}
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "private_account", label: "Private account", desc: "Only approved followers can see your posts" },
          { key: "show_activity_status", label: "Show activity status", desc: "Let others see when you were last active" },
          { key: "profile_view_notifications", label: "Profile view notifications", desc: "Get an in-app notification when someone views your profile" },
          { key: "chat_screenshot_notifications", label: "Chat screenshot alerts", desc: "Browsers do not report chat screenshots, so alerts cannot be provided in this app.", unavailable: true },
        ]}
      />
    );
  }

  if (subScreen === "theme") {
    return <ThemeScreen themeMode={themeMode} setThemeMode={setThemeMode} onBack={() => setSubScreen(null)} t={t} />;
  }

  if (subScreen === "switch_account") {
    return (
      <SwitchAccountScreen
        profile={profile}
        otherAccounts={otherAccounts}
        onSwitch={(a) => { onSwitchAccount(a); setSubScreen(null); }}
        onAddAccount={(a) => { onAddAccount(a); setSubScreen(null); }}
        onBack={() => setSubScreen(null)}
        t={t}
      />
    );
  }

  if (subScreen === "linked_accounts" || subScreen === "connected_apps") {
    return (
      <ConnectionsScreen
        variant={subScreen}
        title={subScreen === "linked_accounts" ? "Linked accounts" : "Connected apps and websites"}
        connections={connections}
        onToggle={(key) => onToggleConnection(key)}
        onBack={() => setSubScreen(null)}
        t={t}
      />
    );
  }

  if (subScreen === "ad_prefs") {
    return (
      <ToggleGroupScreen
        title="Ad preferences"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "ads_personalized", label: "Personalized ads", desc: "Use your activity to show more relevant ads" },
          { key: "ads_partner_data", label: "Partner data", desc: "Allow ad partners to use your data for targeting" },
        ]}
      />
    );
  }

  if (subScreen === "personalization") {
    return (
      <ToggleGroupScreen
        title="Personalization settings"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "personalize_recommendations", label: "Personalized recommendations", desc: "Tailor what you see based on your activity" },
          { key: "personalize_search", label: "Personalized search", desc: "Use your history to improve search results" },
        ]}
      />
    );
  }

  if (subScreen === "location") {
    return (
      <ToggleGroupScreen
        title="Location settings"
        onBack={() => setSubScreen(null)}
        t={t}
        values={appSettings}
        onToggle={(k) => updateAppSettings({ [k]: !appSettings[k] })}
        items={[
          { key: "location_services", label: "Location services", desc: "Allow Converse to access your location" },
          { key: "location_tag_posts", label: "Add location to posts", desc: "Suggest your location when you create a post" },
        ]}
      />
    );
  }

  if (subScreen === "payment_methods") {
    return <PaymentMethodsScreen paymentMethods={paymentMethods} setPaymentMethods={setPaymentMethods} onBack={() => setSubScreen(null)} t={t} />;
  }

  if (subScreen === "subscription") {
    return <SubscriptionScreen isPremium={isPremium} setIsPremium={setIsPremium} onBack={() => setSubScreen(null)} t={t} />;
  }

  if (subScreen === "data_privacy") {
    return (
      <InfoPage
        title="Data and privacy"
        onBack={() => setSubScreen(null)}
        t={t}
        paragraphs={[
          "Converse uses the information in your account — profile details, messages, and posts — only to operate the app for you.",
          "This prototype build keeps everything in your current session only; nothing is uploaded to a server or shared with third parties.",
          "You can export a copy of your data any time from Data usage, and delete your account from the section below.",
        ]}
      />
    );
  }

  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", background: t.bg, backgroundImage: t.bgGradient, zIndex: 55 }}>
      {/* header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "16px 16px 12px",
          background: t.surfaceStrong,
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          borderBottom: `1px solid ${t.divider}`,
        }}
      >
        <button onClick={onBack} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
          <ChevronLeft size={22} color={t.text} />
        </button>
        <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 18, color: t.text }}>Settings</span>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "6px 16px 40px" }}>
        {/* profile mini card */}
        <button
          onClick={onViewProfile}
          style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 4px", background: "none", border: "none", cursor: "pointer", textAlign: "left", borderBottom: `1px solid ${t.divider}`, marginBottom: 6 }}
        >
          <Avatar initials="YOU" grad={profile.avatarGrad} image={profile.avatarImage} size={46} t={t} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14.5, color: t.text }}>{profile.username}</div>
            <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>View your profile</div>
          </div>
          <ChevronRight size={17} color={t.textDim} />
        </button>

        {SETTINGS_GROUPS.map((group) => (
          <div key={group.title} style={{ marginBottom: 18 }}>
            <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, fontWeight: 700, color: t.textDim, letterSpacing: 0.6, textTransform: "uppercase", margin: "10px 4px 4px" }}>
              {group.title}
            </div>
            <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
              {group.items.map((item, i) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.key}
                    onClick={() => handleRow(item)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 11,
                      padding: "11px 12px",
                      borderBottom: i < group.items.length - 1 ? `1px solid ${t.divider}` : "none",
                      cursor: item.kind ? "default" : "pointer",
                    }}
                  >
                    <Icon size={16} color={t.textDim} style={{ flexShrink: 0 }} />
                    <span style={{ flex: 1, fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text }}>{item.label}</span>

                    {item.key === "theme" && (
                      <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim, marginRight: 2 }}>
                        {themeMode === "device" ? "Device" : themeMode === "light" ? "Light" : "Dark"}
                      </span>
                    )}
                    {item.kind === "toggle2fa" && <ToggleSwitch on={twoFA} onClick={() => setTwoFA((v) => !v)} t={t} />}
                    {!item.kind && <ChevronRight size={16} color={t.textDim} />}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {/* account actions */}
        <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden", marginTop: 4 }}>
          <button
            onClick={() => setConfirmAction("logout")}
            style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "12px", background: "none", border: "none", borderBottom: `1px solid ${t.divider}`, cursor: "pointer", textAlign: "left" }}
          >
            <LogOut size={16} color={t.text} />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>Log out</span>
          </button>
          <button
            onClick={() => setConfirmAction("deactivate")}
            style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "12px", background: "none", border: "none", borderBottom: `1px solid ${t.divider}`, cursor: "pointer", textAlign: "left" }}
          >
            <UserX size={16} color="#FF9A2E" />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: "#FF9A2E" }}>Deactivate account</span>
          </button>
          <button
            onClick={() => { setDeleteConfirmation(""); setDeleteError(""); setConfirmAction("delete"); }}
            style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "12px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}
          >
            <Trash2 size={16} color="#FF4D4D" />
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: "#FF4D4D" }}>Delete account</span>
          </button>
        </div>

        <div style={{ textAlign: "center", padding: "22px 10px 4px", fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>
          Converse · prototype build
        </div>
      </div>

      {confirmAction === "logout" && (
        <ConfirmModal
          title="Log out?"
          body="You'll need to sign back in to see your feed, chats and notifications."
          confirmLabel="Log out"
          onConfirm={() => { setConfirmAction(null); onLogout(); }}
          onCancel={() => setConfirmAction(null)}
          t={t}
        />
      )}
      {confirmAction === "deactivate" && (
        <ConfirmModal
          title="Deactivate your account?"
          body="Your profile, posts and messages will be hidden until you log back in. This is a prototype — no real account is affected."
          confirmLabel="Deactivate"
          danger
          onConfirm={() => { setConfirmAction(null); onDeactivate(); showToast("Demo only — no real account was deactivated"); }}
          onCancel={() => setConfirmAction(null)}
          t={t}
        />
      )}
      {confirmAction === "delete" && (
        <ConfirmModal
          title="Delete your account?"
          body="Your profile and content will be removed, and your login credentials revoked. Completed payment, payout, and safety records may be retained. Cancel active subscriptions and resolve pending transactions first."
          confirmLabel={deletingAccount ? "Deleting account..." : "Delete permanently"}
          danger
          confirmDisabled={deletingAccount || deleteConfirmation !== profile.username}
          onConfirm={() => {
            setDeletingAccount(true);
            setDeleteError("");
            onDelete(deleteConfirmation).catch((error) => {
              setDeletingAccount(false);
              setDeleteError(error.message);
            });
          }}
          onCancel={() => setConfirmAction(null)}
          t={t}
        >
          <label style={{ display: "block", marginBottom: 14, fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim }}>
            Type <strong style={{ color: t.text }}>{profile.username}</strong> to confirm.
            <input
              autoComplete="off"
              value={deleteConfirmation}
              onChange={(event) => setDeleteConfirmation(event.target.value)}
              aria-label="Type your username to confirm account deletion"
              style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 7, padding: "11px 12px", borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, font: "inherit" }}
            />
          </label>
          {deleteError && <div role="alert" style={{ color: "#FF4D4D", fontSize: 12, lineHeight: 1.45, marginBottom: 12 }}>{deleteError}</div>}
        </ConfirmModal>
      )}

      {toast && (
        <div
          style={{
            position: "absolute",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            background: t.surfaceStrong,
            border: `1px solid ${t.surfaceBorder}`,
            backdropFilter: "blur(14px)",
            padding: "9px 16px",
            borderRadius: 20,
            fontFamily: "'Inter', sans-serif",
            fontSize: 12,
            color: t.text,
            whiteSpace: "nowrap",
            boxShadow: t.shadow,
            zIndex: 95,
            maxWidth: "88%",
            textAlign: "center",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------
   ALERTS / NOTIFICATIONS
--------------------------------------------------------- */
function notifIcon(type) {
  if (type === "like") return { Icon: Heart, bg: "#FF3D5A" };
  if (type === "comment") return { Icon: MessageSquare, bg: "#3D7EFF" };
  if (type === "follow") return { Icon: UserPlus, bg: "#3FC7BE" };
  if (type === "mention") return { Icon: AtSign, bg: "#FFC93D" };
  if (type === "profile_view") return { Icon: Eye, bg: "#8A7BFF" };
  return { Icon: Sparkles, bg: "#FF6A3D" };
}

function NotifRow({ n, onRead, onOpenProfile, t }) {
  const [following, setFollowing] = useState(false);
  const { Icon, bg } = notifIcon(n.type);
  return (
    <button
      onClick={() => { onRead(n.id); if (n.type !== "system") onOpenProfile({ username: n.name, initials: n.initials, grad: n.grad }); }}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 11,
        padding: "11px 16px",
        background: n.unread ? `${bg}0d` : "transparent",
        border: "none",
        borderBottom: `1px solid ${t.divider}`,
        cursor: "pointer",
        textAlign: "left",
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: n.unread ? t.accent : "transparent", flexShrink: 0 }} />
      <div style={{ position: "relative", flexShrink: 0 }}>
        <Avatar initials={n.initials} grad={n.grad} size={40} t={t} />
        <div style={{ position: "absolute", bottom: -2, right: -2, width: 18, height: 18, borderRadius: "50%", background: bg, border: `2px solid ${t.bg}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon size={9} color="#fff" fill={n.type === "like" ? "#fff" : "none"} />
        </div>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, lineHeight: 1.4 }}>
          <span style={{ fontWeight: 600 }}>{n.name}</span> {n.text}
        </span>
        <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim, marginTop: 2 }}>{n.time} ago</div>
      </div>
      {n.type === "follow" && (
        <span
          onClick={(e) => { e.stopPropagation(); setFollowing((f) => !f); }}
          style={{
            fontFamily: "'Inter', sans-serif",
            fontSize: 11.5,
            fontWeight: 600,
            padding: "6px 13px",
            borderRadius: 20,
            flexShrink: 0,
            color: following ? t.text : "#fff",
            background: following ? t.surface : `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
            border: following ? `1px solid ${t.surfaceBorder}` : "none",
          }}
        >
          {following ? "Following" : "Follow back"}
        </span>
      )}
      {n.thumb && (
        <div style={{ width: 40, height: 40, borderRadius: 8, flexShrink: 0, background: `linear-gradient(155deg, ${n.thumb[0]}, ${n.thumb[1]} 55%, ${n.thumb[2]})` }} />
      )}
    </button>
  );
}

function AlertsScreen({ notifs, setNotifs, onOpenProfile, onMarkProfileViewsRead, t }) {
  const unreadCount = notifs.filter((n) => n.unread).length;
  const groups = ["New", "Earlier"];

  const markRead = (id) => {
    setNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, unread: false } : n)));
    if (String(id).startsWith("profile-view-")) onMarkProfileViewsRead();
  };
  const markAllRead = () => {
    setNotifs((prev) => prev.map((n) => ({ ...n, unread: false })));
    if (notifs.some((notification) => notification.type === "profile_view" && notification.unread)) onMarkProfileViewsRead();
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 16px 4px" }}>
        <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>
          {unreadCount > 0 ? `${unreadCount} unread` : "You're all caught up"}
        </span>
        {unreadCount > 0 && (
          <button onClick={markAllRead} style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.accent }}>
            Mark all as read
          </button>
        )}
      </div>
      {groups.map((g) => {
        const rows = notifs.filter((n) => n.group === g);
        if (!rows.length) return null;
        return (
          <div key={g}>
            <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, fontWeight: 700, color: t.textDim, letterSpacing: 0.6, textTransform: "uppercase", padding: "12px 16px 4px" }}>{g}</div>
            {rows.map((n) => (
              <NotifRow key={n.id} n={n} onRead={markRead} onOpenProfile={onOpenProfile} t={t} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------
   PROFILE
--------------------------------------------------------- */
const AVATAR_GRAD_OPTIONS = [
  ["#FF6A3D", "#FF3D6A"],
  ["#3FC7BE", "#3D7EFF"],
  ["#8A7BFF", "#3FC7BE"],
  ["#FFC93D", "#FF6A3D"],
  ["#FF3D9E", "#FF6A3D"],
  ["#3D7EFF", "#8A7BFF"],
];

const COVER_GRAD_OPTIONS = [
  ["#FF6A3D", "#3D7EFF"],
  ["#8A7BFF", "#3FC7BE"],
  ["#FF3D9E", "#FFC93D"],
  ["#3FC7BE", "#FF6A3D"],
  ["#0f1f2e", "#3D7EFF"],
  ["#FFC93D", "#FF3D6A"],
];

/* ---------------------------------------------------------
   CREATE / EDIT POST
--------------------------------------------------------- */
function CameraCapture({ onClose, onCapture, dataSaver = false, t }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const [facingMode, setFacingMode] = useState("environment");
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [liveFilter, setLiveFilter] = useState(MEDIA_FILTERS.find((filter) => filter.name === "Original"));
  const cameraFilters = ["Original", "Vivid", "Warm", "Cool", "Mono", "Noir", "Teal and Orange", "Sepia"]
    .map((name) => MEDIA_FILTERS.find((filter) => filter.name === name));

  useEffect(() => {
    let disposed = false;
    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access is not available in this browser.");
        const stream = await navigator.mediaDevices.getUserMedia({
          video: dataSaver
            ? { facingMode: { ideal: facingMode }, width: { ideal: 960 }, height: { ideal: 1280 } }
            : { facingMode: { ideal: facingMode } },
          audio: true,
        });
        if (disposed) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        setCameraReady(true);
        if (videoRef.current) videoRef.current.srcObject = stream;
      } catch (cameraError) {
        if (!disposed) setError(cameraError.message || "Camera or microphone permission was denied. You can upload media instead.");
      }
    };
    startCamera();
    return () => {
      disposed = true;
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [facingMode, dataSaver]);

  useEffect(() => {
    if (!recording) return undefined;
    const timer = window.setInterval(() => {
      setSeconds((current) => {
        if (current >= 29) recorderRef.current?.stop();
        return current + 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  const saveBlob = async (blob, isVideo) => {
    setSaving(true);
    try {
      const dataUrl = isVideo ? await readBlobAsDataUrl(blob) : await prepareImageUpload(blob, dataSaver);
      const outputBytes = Math.floor((dataUrl.split(",")[1]?.length || 0) * 0.75);
      if (outputBytes > 5 * 1024 * 1024) {
        throw new Error("This capture is larger than 5 MB. Record a shorter clip or use the upload option.");
      }
      onCapture({
        dataUrl,
        isVideo,
        filter: liveFilter.css || "none",
        baseFilter: liveFilter.css || "none",
        filterName: liveFilter.name,
        filterIds: [liveFilter.id],
      });
      onClose();
    } catch (captureError) {
      setError(captureError.message || "The camera capture could not be prepared.");
    } finally {
      setSaving(false);
    }
  };

  const takePhoto = () => {
    const video = videoRef.current;
    if (!video?.videoWidth || !video?.videoHeight) {
      setError("The camera is not ready yet.");
      return;
    }
    const canvas = document.createElement("canvas");
    const scale = dataSaver ? Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight)) : 1;
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) setError("The photo could not be captured.");
      else saveBlob(blob, false);
    }, "image/jpeg", dataSaver ? 0.72 : 0.9);
  };

  const toggleRecording = () => {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    if (!cameraReady || !streamRef.current || typeof MediaRecorder === "undefined") {
      setError("In-app video recording is not supported here. Upload a video instead.");
      return;
    }
    const mimeType = ["video/webm;codecs=vp8,opus", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("This browser does not provide a supported recording format. Upload a video instead.");
      return;
    }
    try {
      chunksRef.current = [];
      const recorder = new MediaRecorder(streamRef.current, {
        mimeType,
        videoBitsPerSecond: dataSaver ? 500_000 : 1_500_000,
        audioBitsPerSecond: dataSaver ? 48_000 : 96_000,
      });
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => setError("Video recording failed. Please try again or upload a video.");
      recorder.onstop = () => {
        setRecording(false);
        if (!streamRef.current) return;
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size) saveBlob(blob, true);
        else setError("No video data was recorded.");
      };
      recorder.start(500);
      setSeconds(0);
      setError("");
      setRecording(true);
    } catch (recordingError) {
      setError(recordingError.message || "The browser could not start recording.");
    }
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 100, display: "flex", flexDirection: "column", justifyContent: "center", background: "rgba(0,0,0,0.94)", padding: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <span style={{ color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700 }}>Camera{recording ? ` · 00:${String(seconds).padStart(2, "0")}` : ""}</span>
        <button onClick={onClose} aria-label="Close camera" style={{ border: 0, background: "none", padding: 8, cursor: "pointer" }}><X color="#fff" size={22} /></button>
      </div>
      <video ref={videoRef} autoPlay playsInline muted style={{ width: "100%", maxHeight: "65vh", aspectRatio: "3/4", objectFit: "cover", filter: liveFilter.css || "none", background: "#151515", borderRadius: 18 }} />
      <div style={{ display: "flex", gap: 7, overflowX: "auto", padding: "10px 0 2px" }} aria-label="Live camera filters">
        {cameraFilters.map((filter) => (
          <button key={filter.id} type="button" onClick={() => setLiveFilter(filter)} aria-pressed={liveFilter.id === filter.id} style={{ flexShrink: 0, padding: "7px 10px", borderRadius: 18, border: `1px solid ${liveFilter.id === filter.id ? t.accent : "#555"}`, background: liveFilter.id === filter.id ? `${t.accent}33` : "#222", color: "#fff", font: "600 10px Inter, sans-serif", cursor: "pointer" }}>{filter.name}</button>
        ))}
      </div>
      {error && <div role="alert" style={{ color: "#ffb4b4", font: "13px Inter, sans-serif", marginTop: 12 }}>{error}</div>}
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 22, marginTop: 20 }}>
        <button disabled={recording || saving || !cameraReady} onClick={() => { setCameraReady(false); setFacingMode((mode) => mode === "environment" ? "user" : "environment"); }} style={{ padding: 11, borderRadius: 50, border: "1px solid #666", background: "#222", color: "#fff", cursor: "pointer" }} aria-label="Switch camera"><RotateCcw size={20} /></button>
        <button disabled={!cameraReady || recording || saving} onClick={takePhoto} style={{ width: 58, height: 58, borderRadius: "50%", border: "4px solid white", background: t.accent, cursor: "pointer" }} aria-label="Take photo" />
        <button disabled={saving} onClick={toggleRecording} style={{ minWidth: 72, padding: "11px 14px", borderRadius: 24, border: "1px solid #666", background: recording ? "#dc3545" : "#222", color: "#fff", font: "600 12px Inter, sans-serif", cursor: "pointer" }}>{recording ? "Stop" : "Record"}</button>
      </div>
      <div style={{ color: "#aaa", font: "11px Inter, sans-serif", textAlign: "center", marginTop: 10 }}>Up to 30 seconds · captures over 5 MB are rejected</div>
    </div>
  );
}

function CreatePostModal({ editingPost, reelMode = false, onClose, onSubmit, initialMusic, availableSounds = [], dataSaver = false, t }) {
  const isEdit = !!editingPost;
  const [step, setStep] = useState(isEdit ? "details" : "media");
  const initialMedia = editingPost?.media?.length
    ? editingPost.media
    : editingPost?.video || editingPost?.image
    ? [{ dataUrl: editingPost.video || editingPost.image, isVideo: editingPost.type === "video", filter: editingPost.filterCss || "none" }]
    : [];
  const [mediaItems, setMediaItems] = useState(initialMedia);
  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const [caption, setCaption] = useState(editingPost?.caption || "");
  const [tagged, setTagged] = useState(editingPost?.tagged || []);
  const [music, setMusic] = useState(editingPost?.music || initialMusic || null);
  const [soundTitle, setSoundTitle] = useState("");
  const [soundArtist, setSoundArtist] = useState("");
  const [soundRightsConfirmed, setSoundRightsConfirmed] = useState(false);
  const [location, setLocation] = useState(editingPost?.location || "");
  const [pickerOpen, setPickerOpen] = useState(null); // 'tag' | 'music' | 'location'
  const [cameraOpen, setCameraOpen] = useState(false);
  const [filterIntensity, setFilterIntensity] = useState(100);
  const [templateId, setTemplateId] = useState("");
  const [templateSearch, setTemplateSearch] = useState("");
  const [templateCategory, setTemplateCategory] = useState("All templates");
  const [templateError, setTemplateError] = useState("");
  const [templateProgress, setTemplateProgress] = useState(0);
  const [renderingTemplate, setRenderingTemplate] = useState(false);
  const [templateTitle, setTemplateTitle] = useState("");
  const [templateCaption, setTemplateCaption] = useState("");
  const [templateFont, setTemplateFont] = useState("sans-serif");
  const [templateTextPosition, setTemplateTextPosition] = useState("bottom");
  const [templateAspectRatio, setTemplateAspectRatio] = useState("9:16");
  const [templateOutput, setTemplateOutput] = useState(null);
  const [templateDraftSaved, setTemplateDraftSaved] = useState(false);
  const [hasSavedTemplateDraft, setHasSavedTemplateDraft] = useState(false);
  const fileInputRef = useRef(null);
  const audioInputRef = useRef(null);

  const activeMedia = mediaItems[activeMediaIndex] || null;
  const selectedTemplate = VIDEO_TEMPLATES.find((template) => template.id === templateId) || null;

  useEffect(() => {
    let active = true;
    loadTemplateDraft().then((draft) => {
      if (active) setHasSavedTemplateDraft(Boolean(draft));
    }).catch((error) => {
      if (active && error.message !== "Draft storage is not supported by this browser.") setTemplateError(error.message);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!templateOutput && templateProgress > 0 && !renderingTemplate) setTemplateProgress(0);
  }, [templateOutput, templateProgress, renderingTemplate]);

  const readAsDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const handleFile = async (e) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length === 0) return;
    const existingBytes = mediaItems.reduce((total, item) => {
      const base64Length = item.dataUrl?.split(",")[1]?.length || 0;
      return total + Math.floor(base64Length * 0.75);
    }, 0);
    const incomingVideo = files.some((file) => file.type.startsWith("video/"));
    if (reelMode && (files.some((file) => !file.type.startsWith("video/") && !file.type.startsWith("image/")) ||
      (incomingVideo && (files.length !== 1 || mediaItems.length > 0)) ||
      (mediaItems.some((item) => item.isVideo) && files.length > 0) ||
      (files.length + mediaItems.length > 10))) {
      setTemplateError("Choose one video, or up to ten photos for a template.");
      return;
    }
    setTemplateError("");
    setTemplateProgress(0);
    setTemplateOutput(null);
    try {
      const prepared = await Promise.all(files.map(async (file) => ({
        dataUrl: file.type.startsWith("image/") ? await prepareImageUpload(file, dataSaver) : await readAsDataUrl(file),
        isVideo: file.type.startsWith("video/"),
        filter: "none",
      })));
      const selectedBytes = prepared.reduce((total, item) => total + Math.floor((item.dataUrl.split(",")[1]?.length || 0) * 0.75), 0);
      if (reelMode && existingBytes + selectedBytes > 3.5 * 1024 * 1024) {
        setTemplateError("The combined upload must be 3.5 MB or smaller. Turn on Data saver to reduce photo sizes.");
        return;
      }
      const firstNewIndex = mediaItems.length;
      setMediaItems((previous) => [...previous, ...prepared]);
      setActiveMediaIndex(firstNewIndex);
    } catch (error) {
      setTemplateError(error.message || "The selected media could not be prepared.");
    }
  };

  const handleAudioFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["audio/mpeg", "audio/mp4", "audio/ogg", "audio/webm"].includes(file.type)) {
      window.alert("Choose an MP3, MP4 audio, OGG, or WebM audio file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      window.alert("Audio files must be 5 MB or smaller.");
      return;
    }
    const audioUrl = await readAsDataUrl(file);
    setTemplateOutput(null);
    setMusic({
      title: soundTitle.trim() || file.name.replace(/\.[^.]+$/, "").slice(0, 120),
      artist: soundArtist.trim() || "Original audio",
      audioUrl,
      licenseConfirmed: soundRightsConfirmed,
      reusable: soundRightsConfirmed,
    });
  };

  const removeMediaItem = (idx) => {
    setTemplateOutput(null);
    setMediaItems((prev) => prev.filter((_, i) => i !== idx));
    setActiveMediaIndex((i) => Math.max(0, i >= idx ? i - 1 : i));
  };

  const setActiveFilter = (css, name, filterIds = []) => {
    setFilterIntensity(100);
    setTemplateError("");
    setTemplateOutput(null);
    setMediaItems((prev) => prev.map((m, i) => (i === activeMediaIndex
      ? { ...m, baseFilter: css, filter: css, filterName: name, filterIds }
      : m)));
  };

  const resetActiveFilter = () => {
    setFilterIntensity(100);
    setTemplateError("");
    setTemplateOutput(null);
    setMediaItems((prev) => prev.map((m, i) => (i === activeMediaIndex
      ? { ...m, baseFilter: "none", filter: "none", filterName: "Original", filterIds: [] }
      : m)));
  };

  const updateFilterIntensity = (value) => {
    const intensity = Number(value);
    setFilterIntensity(intensity);
    setMediaItems((previous) => previous.map((item, index) => {
      if (index !== activeMediaIndex) return item;
      const baseFilter = item.baseFilter || item.filter || "none";
      return { ...item, baseFilter, filter: filterAtIntensity(baseFilter, intensity) };
    }));
    setTemplateOutput(null);
  };

  const selectTemplate = (template) => {
    setTemplateId(template.id);
    setTemplateTitle("");
    setTemplateCaption("");
    setTemplateTextPosition(template.textPosition);
    setTemplateOutput(null);
    setTemplateProgress(0);
    setTemplateError("");
  };

  const renderVideoTemplate = async (template, sourceMedia) => {
    if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) {
      setTemplateError("Video template export is not supported by this browser.");
      return;
    }
    if (typeof HTMLVideoElement.prototype.captureStream !== "function") {
      setTemplateError("This browser cannot preserve the video's audio while rendering a template. Try Chrome or Edge.");
      return;
    }
    setRenderingTemplate(true);
    setTemplateError("");
    setTemplateProgress(0);
    let recorder = null;
    let recordingStream = null;
    let sourceStream = null;
    let animationFrame = 0;
    let video = null;
    try {
      const ratio = templateAspectRatio.split(":").map(Number);
      const outputScale = 720 / Math.max(ratio[0], ratio[1]);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(2, Math.round(ratio[0] * outputScale));
      canvas.height = Math.max(2, Math.round(ratio[1] * outputScale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser could not prepare the video canvas.");

      video = document.createElement("video");
      video.preload = "auto";
      video.playsInline = true;
      const metadataReady = new Promise((resolve, reject) => {
        video.onloadedmetadata = resolve;
        video.onerror = () => reject(new Error("The selected video could not be loaded. Try an MP4 or WebM video."));
      });
      video.src = sourceMedia.dataUrl;
      await metadataReady;
      if (!Number.isFinite(video.duration) || video.duration <= 0) {
        throw new Error("The selected video has no readable duration.");
      }
      if (video.duration > 30) throw new Error("Video templates support clips up to 30 seconds. Trim the clip and try again.");
      if (!video.videoWidth || !video.videoHeight) throw new Error("The selected video has no readable picture.");

      sourceStream = video.captureStream();
      const sourceAudioTracks = sourceStream.getAudioTracks();
      recordingStream = canvas.captureStream(15);
      sourceAudioTracks.forEach((track) => recordingStream.addTrack(track));
      const mimeType = [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp8,opus",
        "video/webm;codecs=vp8",
        "video/webm",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error("This browser has no supported video export format for template editing.");

      const chunks = [];
      recorder = new MediaRecorder(recordingStream, { mimeType, videoBitsPerSecond: dataSaver ? 350_000 : 700_000 });
      const finished = new Promise((resolve, reject) => {
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        recorder.onerror = () => reject(new Error("The browser stopped while exporting the video."));
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      });
      const durationMs = video.duration * 1000;
      const startedAt = performance.now();
      const title = templateTitle.trim() || template.name;
      const filter = [template.filter, sourceMedia.filter].filter((value) => value && value !== "none").join(" ") || "none";
      let lastProgress = -1;
      let drawError = null;
      const drawFrame = (now) => {
        try {
          const elapsed = Math.max(0, now - startedAt);
          const progress = Math.min(1, elapsed / durationMs);
          const sourceRatio = video.videoWidth / video.videoHeight;
          const canvasRatio = canvas.width / canvas.height;
          const fittedWidth = sourceRatio > canvasRatio ? canvas.width : canvas.height * sourceRatio;
          const fittedHeight = sourceRatio > canvasRatio ? canvas.width / sourceRatio : canvas.height;
          context.fillStyle = "#101014";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.save();
          context.filter = filter;
          context.drawImage(
            video,
            0,
            0,
            video.videoWidth,
            video.videoHeight,
            (canvas.width - fittedWidth) / 2,
            (canvas.height - fittedHeight) / 2,
            fittedWidth,
            fittedHeight,
          );
          context.restore();
          if (template.overlay) {
            context.fillStyle = template.overlay;
            context.fillRect(0, 0, canvas.width, canvas.height);
          }
          const gradient = context.createLinearGradient(0, canvas.height * 0.55, 0, canvas.height);
          gradient.addColorStop(0, "rgba(0,0,0,0)");
          gradient.addColorStop(1, "rgba(0,0,0,0.7)");
          context.fillStyle = gradient;
          context.fillRect(0, 0, canvas.width, canvas.height);
          const position = templateTextPosition === "template" ? template.textPosition : templateTextPosition;
          const titleY = position === "top" ? canvas.height * 0.16 : position === "middle" ? canvas.height * 0.52 : canvas.height * 0.84;
          context.fillStyle = "#fff";
          context.font = `700 ${Math.max(20, Math.round(canvas.width * 0.066))}px ${templateFont}`;
          context.textAlign = "center";
          context.textBaseline = "middle";
          context.shadowColor = "rgba(0,0,0,0.6)";
          context.shadowBlur = 8;
          context.fillText(title.slice(0, 64), canvas.width / 2, titleY, canvas.width - 48);
          if (templateCaption.trim()) {
            context.font = `500 ${Math.max(13, Math.round(canvas.width * 0.033))}px ${templateFont}`;
            context.fillText(templateCaption.trim().slice(0, 100), canvas.width / 2, Math.min(canvas.height - 36, titleY + canvas.height * 0.065), canvas.width - 54);
          }
          const currentProgress = Math.min(99, Math.floor(progress * 100));
          if (currentProgress !== lastProgress) {
            lastProgress = currentProgress;
            setTemplateProgress(currentProgress);
          }
          if (elapsed < durationMs && !video.ended) animationFrame = requestAnimationFrame(drawFrame);
          else if (recorder && recorder.state !== "inactive") recorder.stop();
        } catch (error) {
          drawError = error;
          if (recorder && recorder.state !== "inactive") recorder.stop();
        }
      };

      video.currentTime = 0;
      video.onended = () => {
        if (recorder && recorder.state !== "inactive") recorder.stop();
      };
      recorder.start(250);
      await video.play();
      animationFrame = requestAnimationFrame(drawFrame);
      const blob = await finished;
      if (drawError) throw drawError;
      if (!blob.size) throw new Error("The video template export produced an empty file.");
      if (blob.size > 3.5 * 1024 * 1024) throw new Error("The rendered video is over 3.5 MB. Choose a shorter clip and try again.");
      const reader = new FileReader();
      const dataUrl = await new Promise((resolve, reject) => {
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("The rendered video could not be prepared for upload."));
        reader.onerror = () => reject(new Error("The rendered video could not be prepared for upload."));
        reader.readAsDataURL(blob);
      });
      setTemplateOutput({
        dataUrl,
        isVideo: true,
        filter: "none",
        templateId: template.id,
        templateName: template.name,
      });
      setTemplateProgress(100);
    } catch (error) {
      setTemplateError(error.message || "Video template export failed.");
    } finally {
      cancelAnimationFrame(animationFrame);
      if (recorder && recorder.state !== "inactive") recorder.stop();
      recordingStream?.getTracks().forEach((track) => track.stop());
      sourceStream?.getTracks().forEach((track) => track.stop());
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      setRenderingTemplate(false);
    }
  };

  const renderTemplate = async () => {
    const template = VIDEO_TEMPLATES.find((item) => item.id === templateId);
    if (!template || !template.available) {
      setTemplateError("Choose an available template first.");
      return;
    }
    const sourceVideos = mediaItems.filter((item) => item.isVideo);
    if (sourceVideos.length) {
      if (mediaItems.length !== 1) {
        setTemplateError("Choose one video clip by itself to render a video template.");
        return;
      }
      await renderVideoTemplate(template, sourceVideos[0]);
      return;
    }
    const images = mediaItems.filter((item) => !item.isVideo);
    if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) {
      setTemplateError("Video template export is not supported by this browser. You can still publish the original photos.");
      return;
    }
    if (images.length < template.minimumPhotos || images.length > template.maximumPhotos) {
      setTemplateError(`${template.name} needs ${template.minimumPhotos === template.maximumPhotos
        ? `${template.minimumPhotos} photo${template.minimumPhotos === 1 ? "" : "s"}`
        : `${template.minimumPhotos}–${template.maximumPhotos} photos`}.`);
      return;
    }
    setRenderingTemplate(true);
    setTemplateError("");
    setTemplateProgress(0);
    let recordingStream = null;
    let audioContext = null;
    let audioElement = null;
    let animationFrame = 0;
    let recorder = null;
    try {
      const ratio = templateAspectRatio.split(":").map(Number);
      const outputScale = 960 / Math.max(ratio[0], ratio[1]);
      const canvasWidth = Math.max(2, Math.round(ratio[0] * outputScale));
      const canvasHeight = Math.max(2, Math.round(ratio[1] * outputScale));
      const canvas = document.createElement("canvas");
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const fps = 15;
      const frameCanvases = [];
      for (const item of images) {
        const image = await new Promise((resolve, reject) => {
          const loadedImage = new Image();
          loadedImage.onload = () => resolve(loadedImage);
          loadedImage.onerror = () => reject(new Error("A selected photo could not be loaded for the template."));
          loadedImage.src = item.dataUrl;
        });
        const frameCanvas = document.createElement("canvas");
        frameCanvas.width = canvas.width;
        frameCanvas.height = canvas.height;
        const frameContext = frameCanvas.getContext("2d");
        if (!frameContext) throw new Error("This browser could not prepare the video frames.");
        frameContext.fillStyle = "#111";
        frameContext.fillRect(0, 0, frameCanvas.width, frameCanvas.height);
        frameContext.filter = [template.filter, item.filter].filter((filter) => filter && filter !== "none").join(" ") || "none";
        const frameMargin = template.frameStyle === "polaroid" ? 0.07 : 0;
        const imageWidth = frameCanvas.width * (1 - frameMargin * 2);
        const imageHeight = frameCanvas.height * (template.frameStyle === "polaroid" ? 0.8 : 1 - frameMargin * 2);
        const imageScale = Math.max(imageWidth / image.naturalWidth, imageHeight / image.naturalHeight);
        const drawWidth = image.naturalWidth * imageScale;
        const drawHeight = image.naturalHeight * imageScale;
        frameContext.drawImage(image, frameMargin * frameCanvas.width + (imageWidth - drawWidth) / 2, frameMargin * frameCanvas.height + (imageHeight - drawHeight) / 2, drawWidth, drawHeight);
        if (template.frameStyle === "polaroid") {
          frameContext.filter = "none";
          frameContext.fillStyle = "#f3eadc";
          frameContext.fillRect(0, frameCanvas.height * 0.84, frameCanvas.width, frameCanvas.height * 0.16);
        }
        if (template.overlay) {
          frameContext.filter = "none";
          frameContext.fillStyle = template.overlay;
          frameContext.fillRect(0, 0, frameCanvas.width, frameCanvas.height);
        }
        frameCanvases.push(frameCanvas);
        image.src = "";
      }
      if (frameCanvases.length !== images.length || frameCanvases.length === 0) {
        throw new Error("The selected photos could not be prepared for this template.");
      }
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser could not prepare the video canvas.");
      const stream = canvas.captureStream(fps);
      recordingStream = stream;
      if (music?.audioUrl) {
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const audioDestination = audioContext.createMediaStreamDestination();
        audioElement = new Audio(music.audioUrl);
        audioElement.loop = true;
        audioElement.preload = "auto";
        audioContext.createMediaElementSource(audioElement).connect(audioDestination);
        audioDestination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
        await audioContext.resume();
        await audioElement.play();
      }
      const mimeType = [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp8,opus",
        "video/webm;codecs=vp8",
        "video/webm",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error("No supported video export format is available in this browser.");
      const chunks = [];
      const durationMs = frameCanvases.length * template.secondsPerPhoto * 1000;
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: dataSaver ? 450_000 : 1_000_000 });
      const finished = new Promise((resolve, reject) => {
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        recorder.onerror = () => reject(new Error("The browser stopped while exporting the video."));
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      });
      const startedAt = performance.now();
      let lastProgress = -1;
      let drawError = null;
      const scheduleFrame = () => {
        animationFrame = requestAnimationFrame((now) => {
          try {
            drawFrame(now);
          } catch (error) {
            drawError = error;
            if (recorder && recorder.state !== "inactive") recorder.stop();
          }
        });
      };
      const drawImage = (image, alpha = 1, transform = 1, rotation = 0, blur = 0, shiftX = 0) => {
        if (!image) throw new Error("A video frame is missing. Please reselect your photos and try again.");
        const width = canvas.width * transform;
        const height = canvas.height * transform;
        context.save();
        context.globalAlpha = alpha;
        context.filter = blur > 0 ? `blur(${blur}px)` : "none";
        context.translate(canvas.width / 2 + shiftX, canvas.height / 2);
        context.rotate(rotation);
        context.drawImage(image, -width / 2, -height / 2, width, height);
        context.restore();
      };
      const drawFrame = (now) => {
        const timestamp = Number.isFinite(now) ? now : performance.now();
        const elapsed = Math.max(0, timestamp - startedAt);
        const frameDuration = template.secondsPerPhoto * 1000;
        const framePosition = Number.isFinite(frameDuration) && frameDuration > 0
          ? Math.floor(elapsed / frameDuration)
          : 0;
        const frameNumber = Math.min(frameCanvases.length - 1, Math.max(0, framePosition));
        const transitionProgress = Math.min(1, (elapsed % frameDuration) / Math.min(450, frameDuration * 0.3));
        const frame = frameCanvases[frameNumber];
        const previous = frameCanvases[Math.max(0, frameNumber - 1)];
        context.fillStyle = "#101014";
        context.fillRect(0, 0, canvas.width, canvas.height);
        const eased = transitionProgress * transitionProgress * (3 - 2 * transitionProgress);
        if (template.frameStyle === "collage") {
          const gap = Math.max(4, Math.round(canvas.width * 0.012));
          const cellWidth = (canvas.width - gap * 3) / 2;
          const cellHeight = (canvas.height - gap * 3) / 2;
          frameCanvases.slice(0, 4).forEach((photo, index) => {
            const x = gap + (index % 2) * (cellWidth + gap);
            const y = gap + Math.floor(index / 2) * (cellHeight + gap);
            const sourceRatio = photo.width / photo.height;
            const cellRatio = cellWidth / cellHeight;
            const cropWidth = sourceRatio > cellRatio ? photo.height * cellRatio : photo.width;
            const cropHeight = sourceRatio > cellRatio ? photo.height : photo.width / cellRatio;
            context.drawImage(photo, (photo.width - cropWidth) / 2, (photo.height - cropHeight) / 2, cropWidth, cropHeight, x, y, cellWidth, cellHeight);
          });
        } else switch (template.transition) {
          case "fade":
            if (frameNumber > 0) drawImage(previous);
            drawImage(frame, frameNumber === 0 ? 1 : eased);
            break;
          case "flash":
            drawImage(frame);
            if (frameNumber > 0 && transitionProgress < 0.28) {
              context.fillStyle = `rgba(255,255,255,${(1 - transitionProgress / 0.28) * 0.84})`;
              context.fillRect(0, 0, canvas.width, canvas.height);
            }
            break;
          case "swipe":
            if (frameNumber > 0) drawImage(previous);
            context.save();
            context.beginPath();
            context.rect(0, 0, canvas.width * (frameNumber === 0 ? 1 : eased), canvas.height);
            context.clip();
            drawImage(frame);
            context.restore();
            break;
          case "zoom":
            drawImage(frame, 1, 1.15 - 0.15 * eased);
            break;
          case "blur":
            drawImage(frame, 1, 1, 0, frameNumber > 0 ? (1 - eased) * 9 : 0);
            break;
          case "shake": {
            const shake = frameNumber > 0 && transitionProgress < 0.4 ? (1 - transitionProgress / 0.4) * 13 : 0;
            drawImage(frame, 1, 1.06, 0, 0, shake ? Math.sin(elapsed / 12) * shake : 0);
            break;
          }
          case "spin":
            drawImage(frame, 1, 0.86 + 0.14 * eased, frameNumber > 0 ? (1 - eased) * 0.18 : 0);
            break;
          case "cut":
          default:
            drawImage(frame);
        }
        if (template.loop && frameNumber === frameCanvases.length - 1 && elapsed > durationMs - 400) {
          drawImage(frameCanvases[0], (elapsed - durationMs + 400) / 400);
        }
        const gradient = context.createLinearGradient(0, canvas.height * 0.55, 0, canvas.height);
        gradient.addColorStop(0, "rgba(0,0,0,0)");
        gradient.addColorStop(1, "rgba(0,0,0,0.7)");
        context.fillStyle = gradient;
        context.fillRect(0, 0, canvas.width, canvas.height);
        const title = templateTitle.trim() || template.name;
        const titlePosition = templateTextPosition === "template" ? template.textPosition : templateTextPosition;
        const titleY = titlePosition === "top" ? canvas.height * 0.16 : titlePosition === "middle" ? canvas.height * 0.52 : canvas.height * 0.84;
        if (title) {
          const animationProgress = Math.min(1, (elapsed % frameDuration) / 450);
          const animatedTitleY = template.textAnimation === "credits"
            ? canvas.height * 1.05 - (elapsed / durationMs) * canvas.height * 0.72
            : titleY;
          context.save();
          context.globalAlpha = template.textAnimation === "fade" ? animationProgress : 1;
          context.translate(0, template.textAnimation === "rise" ? 22 * (1 - animationProgress) : 0);
          if (template.textAnimation === "pop") {
            const scale = 0.72 + 0.28 * animationProgress;
            context.translate(canvas.width / 2, titleY);
            context.scale(scale, scale);
            context.translate(-canvas.width / 2, -titleY);
          }
          context.fillStyle = "#ffffff";
          context.font = `700 ${Math.max(20, Math.round(canvas.width * 0.066))}px ${templateFont}`;
          context.textAlign = "center";
          context.textBaseline = "middle";
          context.shadowColor = "rgba(0,0,0,0.6)";
          context.shadowBlur = 8;
          context.fillText(title.slice(0, 64), canvas.width / 2, animatedTitleY, canvas.width - 48);
          if (templateCaption.trim()) {
            context.font = `500 ${Math.max(13, Math.round(canvas.width * 0.033))}px ${templateFont}`;
            const captionY = template.textAnimation === "credits" ? animatedTitleY + canvas.height * 0.065 : titleY + canvas.height * 0.065;
            context.fillText(templateCaption.trim().slice(0, 100), canvas.width / 2, Math.min(canvas.height - 36, captionY), canvas.width - 54);
          }
          context.restore();
        }
        const progress = Math.min(99, Math.floor((elapsed / durationMs) * 100));
        if (progress !== lastProgress) {
          lastProgress = progress;
          setTemplateProgress(progress);
        }
        if (elapsed < durationMs) scheduleFrame();
        else recorder.stop();
      };
      recorder.start(250);
      scheduleFrame();
      const blob = await finished;
      if (drawError) throw drawError;
      if (!blob.size) throw new Error("The video template export produced an empty file.");
      if (blob.size > 3.5 * 1024 * 1024) throw new Error("The rendered video is over 3.5 MB. Choose fewer photos or a quicker template.");
      const reader = new FileReader();
      const dataUrl = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("The rendered video could not be prepared for upload."));
        reader.readAsDataURL(blob);
      });
      setTemplateOutput({
        dataUrl,
        isVideo: true,
        filter: "none",
        templateId: template.id,
        templateName: template.name,
      });
      setTemplateProgress(100);
    } catch (error) {
      setTemplateError(error.message || "Video template export failed.");
    } finally {
      cancelAnimationFrame(animationFrame);
      if (recorder && recorder.state !== "inactive") recorder.stop();
      recordingStream?.getTracks().forEach((track) => track.stop());
      audioElement?.pause();
      audioElement?.removeAttribute("src");
      if (audioContext && audioContext.state !== "closed") {
        await audioContext.close().catch((error) => setTemplateError(error.message || "The audio renderer did not close cleanly."));
      }
      setRenderingTemplate(false);
    }
  };

  const saveTemplateDraft = async () => {
    try {
      await storeTemplateDraft({
        mediaItems,
        caption,
        tagged,
        music,
        location,
        templateId,
        templateTitle,
        templateCaption,
        templateFont,
        templateTextPosition,
        templateAspectRatio,
        templateOutput,
        updatedAt: Date.now(),
      });
      setTemplateDraftSaved(true);
      setHasSavedTemplateDraft(true);
      setTemplateError("");
    } catch (error) {
      setTemplateDraftSaved(false);
      setTemplateError(error.message || "This draft could not be saved on this device.");
    }
  };

  const restoreTemplateDraft = async () => {
    try {
      const draft = await loadTemplateDraft();
      if (!draft) {
        setTemplateError("There is no saved video-template draft on this device.");
        return;
      }
      setMediaItems(draft.mediaItems || []);
      setCaption(draft.caption || "");
      setTagged(draft.tagged || []);
      setMusic(draft.music || null);
      setLocation(draft.location || "");
      setTemplateId(draft.templateId || "");
      setTemplateTitle(draft.templateTitle || "");
      setTemplateCaption(draft.templateCaption || "");
      setTemplateFont(draft.templateFont || "sans-serif");
      setTemplateTextPosition(draft.templateTextPosition || "bottom");
      setTemplateAspectRatio(draft.templateAspectRatio || "9:16");
      setTemplateOutput(draft.templateOutput || null);
      setActiveMediaIndex(0);
      setTemplateDraftSaved(true);
      setTemplateError("");
    } catch (error) {
      setTemplateError(error.message || "The saved draft could not be restored.");
    }
  };

  const toggleTag = (username) => {
    setTagged((prev) => (prev.includes(username) ? prev.filter((u) => u !== username) : [...prev, username]));
  };

  const submit = () => {
    const publishMedia = templateOutput ? [templateOutput] : mediaItems;
    const first = publishMedia[0];
    onSubmit({
      media: publishMedia.length > 0 ? publishMedia.map((m) => ({ dataUrl: m.dataUrl, isVideo: m.isVideo, filter: m.filter, filterName: m.filterName, filterIds: m.filterIds })) : undefined,
      image: first && !first.isVideo ? first.dataUrl : null,
      video: first && first.isVideo ? first.dataUrl : null,
      filterCss: first ? first.filter : "none",
      caption: caption.trim(),
      tagged,
      music,
      location: location.trim(),
      type: reelMode || first?.isVideo ? "video" : mediaItems.length === 0 ? "text" : mediaItems.length > 1 ? "carousel" : "photo",
    });
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 90, display: "flex", flexDirection: "column", background: t.bg, backgroundImage: t.bgGradient }}>
      {cameraOpen && <CameraCapture t={t} dataSaver={dataSaver} onClose={() => setCameraOpen(false)} onCapture={(item) => {
        const currentMediaBytes = mediaItems.reduce((total, media) => total + Math.floor(((media.dataUrl?.split(",")[1]?.length) || 0) * 0.75), 0);
        const capturedBytes = Math.floor(((item.dataUrl.split(",")[1]?.length) || 0) * 0.75);
        if (reelMode && (currentMediaBytes + capturedBytes > 3.5 * 1024 * 1024 || mediaItems.length >= 10 ||
          item.isVideo && mediaItems.length > 0 || mediaItems.some((media) => media.isVideo))) {
          setTemplateError("Reels support one video or up to ten photos, with a combined upload size of 3.5 MB.");
          return;
        }
        setTemplateError("");
        setTemplateProgress(0);
        setTemplateOutput(null);
        setActiveMediaIndex(mediaItems.length);
        setMediaItems((items) => [...items, item]);
      }} />}
      {/* header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "16px 16px 12px",
          background: t.surfaceStrong,
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          borderBottom: `1px solid ${t.divider}`,
        }}
      >
        <button onClick={() => (step === "details" && !isEdit ? setStep("media") : onClose())} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
          {step === "details" && !isEdit ? <ChevronLeft size={22} color={t.text} /> : <X size={20} color={t.text} />}
        </button>
        <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>
          {isEdit ? "Edit post" : reelMode ? "Create Reel" : "New post"}
        </span>
        {step === "media" ? (
          <button
            onClick={() => setStep("details")}
            disabled={mediaItems.length === 0}
            style={{ background: "none", border: "none", cursor: mediaItems.length > 0 ? "pointer" : "default", opacity: mediaItems.length > 0 ? 1 : 0.4, fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, color: t.accent }}
          >
            Next
          </button>
        ) : (
          <button
            onClick={submit}
            disabled={renderingTemplate || (reelMode && !templateOutput && !(mediaItems.length === 1 && mediaItems[0].isVideo))}
            style={{ background: "none", border: "none", cursor: renderingTemplate ? "default" : "pointer", opacity: renderingTemplate || (reelMode && !templateOutput && !(mediaItems.length === 1 && mediaItems[0].isVideo)) ? 0.4 : 1, fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, color: t.accent }}
          >
            {isEdit ? "Save" : "Share"}
          </button>
        )}
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "16px" }}>
        {step === "media" && (
          <>
            <input ref={fileInputRef} type="file" accept="image/*,video/*" capture="environment" multiple onChange={handleFile} style={{ display: "none" }} />
            {mediaItems.length === 0 ? (
              <div style={{ display: "grid", gap: 10 }}>
                <button
                  onClick={() => setCameraOpen(true)}
                  style={{
                  width: "100%",
                  minHeight: 110,
                  borderRadius: 18,
                  border: `1.6px dashed ${t.surfaceBorder}`,
                  background: t.surface,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 10,
                  cursor: "pointer",
                  }}
                >
                  <Camera size={22} color={t.accent} />
                  <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, fontWeight: 600, color: t.text }}>Open camera</span>
                  <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, color: t.textDim }}>{reelMode ? "record a Reel or capture photos for a template" : "take a photo or record a video"}</span>
                </button>
                <button onClick={() => fileInputRef.current?.click()} style={{ width: "100%", padding: 13, borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, font: "600 13px Inter, sans-serif", cursor: "pointer" }}>
                  {reelMode ? "Choose a video or photos for a template" : "Upload photos or videos"}
                </button>
              </div>
            ) : (
              <>
                <div style={{ width: "100%", aspectRatio: templateOutput ? templateAspectRatio.replace(":", " / ") : "4 / 5", borderRadius: 18, overflow: "hidden", position: "relative", background: (templateOutput || activeMedia)?.isVideo ? "#000" : "transparent" }}>
                  {(templateOutput || activeMedia)?.isVideo ? (
                    <video key={(templateOutput || activeMedia).dataUrl} src={(templateOutput || activeMedia).dataUrl} controls playsInline style={{ width: "100%", height: "100%", objectFit: "contain", background: "#000", filter: (templateOutput || activeMedia).filter || "none" }} />
                  ) : (
                    <img src={activeMedia?.dataUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", filter: activeMedia?.filter || "none" }} />
                  )}
                  {templateOutput && <div style={{ position: "absolute", top: 10, left: 10, background: "rgba(0,0,0,0.62)", color: "#fff", font: "700 10px Inter, sans-serif", padding: "4px 9px", borderRadius: 12 }}>{templateOutput.templateName} · preview</div>}
                  {mediaItems.length > 1 && (
                    <div style={{ position: "absolute", top: 10, left: 10, background: "rgba(0,0,0,0.5)", color: "#fff", fontSize: 11, fontWeight: 600, padding: "3px 9px", borderRadius: 12, fontFamily: "'Inter', sans-serif" }}>
                      {activeMediaIndex + 1}/{mediaItems.length}
                    </div>
                  )}
                  <button
                    onClick={() => removeMediaItem(activeMediaIndex)}
                    style={{ position: "absolute", top: 10, right: 10, width: 30, height: 30, borderRadius: "50%", background: "rgba(0,0,0,0.45)", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                  >
                    <X size={15} color="#fff" />
                  </button>
                </div>
                {templateOutput && <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}><FilteredMediaExport media={templateOutput} t={t} /></div>}

                {/* filmstrip: switch between items, add more, remove */}
                <div style={{ display: "flex", gap: 10, marginTop: 14, overflowX: "auto", paddingBottom: 4 }}>
                  {mediaItems.map((m, i) => (
                    <button
                      key={i}
                      onClick={() => { setActiveMediaIndex(i); setTemplateOutput(null); setTemplateProgress(0); }}
                      style={{ position: "relative", width: 56, height: 56, borderRadius: 10, overflow: "hidden", border: i === activeMediaIndex ? `2px solid ${t.accent}` : `2px solid transparent`, background: "#000", flexShrink: 0, cursor: "pointer", padding: 0 }}
                    >
                      {m.isVideo ? (
                        <video src={m.dataUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      ) : (
                        <img src={m.dataUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", filter: m.filter || "none" }} />
                      )}
                      {m.isVideo && (
                        <div style={{ position: "absolute", top: 3, right: 3 }}>
                          <Play size={11} color="#fff" fill="#fff" />
                        </div>
                      )}
                    </button>
                  ))}
                  {reelMode && (
                    <button
                      onClick={() => setCameraOpen(true)}
                      aria-label="Capture another photo or video"
                      style={{ width: 56, height: 56, borderRadius: 10, border: `1px solid ${t.surfaceBorder}`, background: t.surface, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: "pointer" }}
                    >
                      <Camera size={18} color={t.accent} />
                    </button>
                  )}
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    style={{ width: 56, height: 56, borderRadius: 10, border: `1.6px dashed ${t.surfaceBorder}`, background: t.surface, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: "pointer" }}
                  >
                    <Plus size={18} color={t.accent} />
                  </button>
                </div>

                {activeMedia && (
                  <MediaFiltersPanel
                    media={activeMedia}
                    t={t}
                    onApply={setActiveFilter}
                    onReset={resetActiveFilter}
                    intensity={filterIntensity}
                    onIntensity={updateFilterIntensity}
                    onError={setTemplateError}
                  />
                )}
              </>
            )}
            {reelMode && (
              <>
                <VideoTemplateLibrary
                  templates={VIDEO_TEMPLATES}
                  categories={VIDEO_TEMPLATE_CATEGORIES.map(({ name }) => name)}
                  category={templateCategory}
                  onCategoryChange={setTemplateCategory}
                  selectedId={templateId}
                  onSelect={selectTemplate}
                  search={templateSearch}
                  onSearch={setTemplateSearch}
                  t={t}
                />
                {selectedTemplate?.available && (
                  <div style={{ marginTop: 10, padding: 12, borderRadius: 14, background: t.surface, border: `1px solid ${t.surfaceBorder}` }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <strong style={{ color: t.text, font: "700 12px Inter, sans-serif" }}>{selectedTemplate.name}</strong>
                      <span style={{ color: t.textDim, font: "10px Inter, sans-serif" }}>{selectedTemplate.secondsPerPhoto}s/photo · {selectedTemplate.transition}</span>
                    </div>
                    <label style={{ display: "block", marginTop: 10, color: t.textDim, font: "10px Inter, sans-serif" }}>Title overlay
                      <input value={templateTitle} onChange={(event) => { setTemplateTitle(event.target.value); setTemplateOutput(null); }} maxLength={64} placeholder={`Default: ${selectedTemplate.name}`} style={{ boxSizing: "border-box", width: "100%", marginTop: 5, padding: 9, borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, background: t.bg, color: t.text, font: "11px Inter, sans-serif" }} />
                    </label>
                    <label style={{ display: "block", marginTop: 8, color: t.textDim, font: "10px Inter, sans-serif" }}>Subtitle / on-screen caption
                      <input value={templateCaption} onChange={(event) => { setTemplateCaption(event.target.value); setTemplateOutput(null); }} maxLength={100} placeholder="Optional short caption" style={{ boxSizing: "border-box", width: "100%", marginTop: 5, padding: 9, borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, background: t.bg, color: t.text, font: "11px Inter, sans-serif" }} />
                    </label>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 7, marginTop: 8 }}>
                      <label style={{ color: t.textDim, font: "10px Inter, sans-serif" }}>Font
                        <select value={templateFont} onChange={(event) => { setTemplateFont(event.target.value); setTemplateOutput(null); }} style={{ width: "100%", marginTop: 5, padding: 7, borderRadius: 8, border: `1px solid ${t.surfaceBorder}`, background: t.bg, color: t.text, font: "10px Inter, sans-serif" }}>
                          <option value="sans-serif">Modern</option><option value="serif">Editorial</option><option value="monospace">Mono</option><option value="cursive">Handwritten</option>
                        </select>
                      </label>
                      <label style={{ color: t.textDim, font: "10px Inter, sans-serif" }}>Text position
                        <select value={templateTextPosition} onChange={(event) => { setTemplateTextPosition(event.target.value); setTemplateOutput(null); }} style={{ width: "100%", marginTop: 5, padding: 7, borderRadius: 8, border: `1px solid ${t.surfaceBorder}`, background: t.bg, color: t.text, font: "10px Inter, sans-serif" }}>
                          <option value="top">Top</option><option value="middle">Middle</option><option value="bottom">Bottom</option>
                        </select>
                      </label>
                      <label style={{ color: t.textDim, font: "10px Inter, sans-serif" }}>Aspect ratio
                        <select value={templateAspectRatio} onChange={(event) => { setTemplateAspectRatio(event.target.value); setTemplateOutput(null); }} style={{ width: "100%", marginTop: 5, padding: 7, borderRadius: 8, border: `1px solid ${t.surfaceBorder}`, background: t.bg, color: t.text, font: "10px Inter, sans-serif" }}>
                          <option value="9:16">9:16</option><option value="4:5">4:5</option><option value="1:1">1:1</option><option value="16:9">16:9</option>
                        </select>
                      </label>
                    </div>
                    <div style={{ marginTop: 8, color: t.textDim, font: "10px Inter, sans-serif" }}>
                      {selectedTemplate.minimumPhotos === selectedTemplate.maximumPhotos
                        ? `Add exactly ${selectedTemplate.minimumPhotos} photo${selectedTemplate.minimumPhotos === 1 ? "" : "s"}`
                        : `Add ${selectedTemplate.minimumPhotos}–${selectedTemplate.maximumPhotos} photos`}
                      {mediaItems.length > 0 ? ` · ${mediaItems.length} selected` : ""}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 9 }}>
                      <span style={{ color: t.textDim, font: "10px Inter, sans-serif" }}>{mediaItems.some((item) => item.isVideo) ? "Original clip audio preserved" : music?.title ? `♫ ${music.title}` : "No music selected"}</span>
                      <button type="button" disabled={mediaItems.some((item) => item.isVideo)} onClick={() => { setPickerOpen("music"); setStep("details"); }} style={{ padding: "6px 9px", borderRadius: 10, border: `1px solid ${t.surfaceBorder}`, background: "transparent", color: t.accent, font: "600 10px Inter, sans-serif", cursor: mediaItems.some((item) => item.isVideo) ? "default" : "pointer", opacity: mediaItems.some((item) => item.isVideo) ? 0.55 : 1 }}>{mediaItems.some((item) => item.isVideo) ? "Music unavailable" : "Choose licensed music"}</button>
                    </div>
                    {mediaItems.some((item) => item.isVideo) && <div style={{ marginTop: 8, color: t.textDim, font: "10px Inter, sans-serif" }}>Video templates retain the original clip audio when available. Added music can be mixed into photo slideshows.</div>}
                    <button disabled={renderingTemplate || mediaItems.length === 0} onClick={renderTemplate} style={{ width: "100%", marginTop: 9, padding: 10, border: 0, borderRadius: 10, background: t.accent, color: "#fff", font: "700 11px Inter, sans-serif", cursor: renderingTemplate || mediaItems.length === 0 ? "default" : "pointer", opacity: mediaItems.length === 0 ? 0.55 : 1 }}>
                      {renderingTemplate ? `Rendering preview · ${templateProgress}%` : templateProgress === 100 ? "Preview rendered · originals preserved" : "Render and preview video"}
                    </button>
                    <div style={{ display: "grid", gridTemplateColumns: hasSavedTemplateDraft ? "1fr 1fr" : "1fr", gap: 7, marginTop: 7 }}>
                      <button type="button" onClick={saveTemplateDraft} style={{ padding: 8, borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, background: "transparent", color: t.text, font: "600 10px Inter, sans-serif", cursor: "pointer" }}>{templateDraftSaved ? "Draft saved" : "Save draft"}</button>
                      {hasSavedTemplateDraft && <button type="button" onClick={restoreTemplateDraft} style={{ padding: 8, borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, background: "transparent", color: t.text, font: "600 10px Inter, sans-serif", cursor: "pointer" }}>Restore saved draft</button>}
                    </div>
                    {mediaItems.length === 0 && <div style={{ marginTop: 7, color: t.textDim, font: "10px Inter, sans-serif" }}>Select a template, then add the requested photos to render a preview.</div>}
                  </div>
                )}
              </>
            )}
            {templateError && <div role="alert" style={{ marginTop: 10, color: "#e45757", font: "11px Inter, sans-serif" }}>{templateError}</div>}
            {mediaItems.length === 0 && !reelMode && (
              <button onClick={() => setStep("details")} style={{ width: "100%", marginTop: 14, padding: "12px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>
                Write a text post instead
              </button>
            )}
          </>
        )}

        {step === "details" && (
          <>
            {(mediaItems.length > 0 || templateOutput) && (
              <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
                <div style={{ position: "relative", width: 64, height: 64, borderRadius: 12, overflow: "hidden", flexShrink: 0, background: (templateOutput || mediaItems[0])?.isVideo ? "#000" : "transparent" }}>
                  {(templateOutput || mediaItems[0])?.isVideo ? (
                    <video src={(templateOutput || mediaItems[0]).dataUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : (
                    <img src={mediaItems[0].dataUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", filter: mediaItems[0].filter || "none" }} />
                  )}
                  {mediaItems.length > 1 && (
                    <div style={{ position: "absolute", bottom: 2, right: 2, background: "rgba(0,0,0,0.6)", color: "#fff", fontSize: 9.5, fontWeight: 700, padding: "1px 5px", borderRadius: 8, fontFamily: "'Inter', sans-serif" }}>
                      +{mediaItems.length - 1}
                    </div>
                  )}
                </div>
                <textarea
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Write a caption…"
                  rows={3}
                  style={{ flex: 1, border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "9px 12px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", resize: "none" }}
                />
              </div>
            )}
            {mediaItems.length === 0 && (
              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="What's on your mind?"
                rows={5}
                style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "12px 14px", fontFamily: "'Inter', sans-serif", fontSize: 14, color: t.text, outline: "none", resize: "none", marginBottom: 16 }}
              />
            )}

            <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
              <button onClick={() => setPickerOpen(pickerOpen === "tag" ? null : "tag")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "12px", background: "none", border: "none", borderBottom: `1px solid ${t.divider}`, cursor: "pointer", textAlign: "left" }}>
                <AtSign size={16} color={t.textDim} />
                <span style={{ flex: 1, fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text }}>Tag people</span>
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim }}>{tagged.length > 0 ? tagged.length : ""}</span>
                <ChevronRight size={15} color={t.textDim} />
              </button>
              <button onClick={() => setPickerOpen(pickerOpen === "music" ? null : "music")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "12px", background: "none", border: "none", borderBottom: `1px solid ${t.divider}`, cursor: "pointer", textAlign: "left" }}>
                <Radio size={16} color={t.textDim} />
                <span style={{ flex: 1, fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text }}>Add music</span>
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim, maxWidth: 100, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{music ? music.title : ""}</span>
                <ChevronRight size={15} color={t.textDim} />
              </button>
              <button onClick={() => setPickerOpen(pickerOpen === "location" ? null : "location")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "12px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
                <MapPin size={16} color={t.textDim} />
                <span style={{ flex: 1, fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text }}>Add location</span>
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim, maxWidth: 100, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{location}</span>
                <ChevronRight size={15} color={t.textDim} />
              </button>
            </div>

            {/* chips */}
            {(tagged.length > 0 || music || location) && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
                {tagged.map((u) => (
                  <span key={u} style={{ display: "flex", alignItems: "center", gap: 5, background: `${t.accent}1a`, color: t.accent, padding: "5px 10px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600 }}>
                    @{u}
                    <X size={11} style={{ cursor: "pointer" }} onClick={() => toggleTag(u)} />
                  </span>
                ))}
                {music && (
                  <span style={{ display: "flex", alignItems: "center", gap: 5, background: `${t.accent2}1a`, color: t.accent2, padding: "5px 10px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600 }}>
                    🎵 {music.title}
                    <X size={11} style={{ cursor: "pointer" }} onClick={() => { setMusic(null); setTemplateOutput(null); }} />
                  </span>
                )}
                {location && (
                  <span style={{ display: "flex", alignItems: "center", gap: 5, background: t.surface, border: `1px solid ${t.surfaceBorder}`, color: t.text, padding: "5px 10px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600 }}>
                    <MapPin size={11} /> {location}
                    <X size={11} style={{ cursor: "pointer" }} onClick={() => setLocation("")} />
                  </span>
                )}
              </div>
            )}

            {pickerOpen === "tag" && (
              <div style={{ marginTop: 14, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
                {SEARCH_PEOPLE.map((p) => {
                  const isSel = tagged.includes(p.username);
                  return (
                    <button key={p.username} onClick={() => toggleTag(p.username)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "none", border: "none", borderBottom: `1px solid ${t.divider}`, cursor: "pointer", textAlign: "left" }}>
                      <Avatar initials={p.initials} grad={p.grad} size={30} t={t} />
                      <span style={{ flex: 1, fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.text }}>{p.username}</span>
                      <div style={{ width: 18, height: 18, borderRadius: "50%", border: `1.6px solid ${isSel ? t.accent : t.surfaceBorder}`, background: isSel ? t.accent : "transparent", display: "flex", alignItems: "center", justifyContent: "center" }}>
                        {isSel && <Check size={11} color="#fff" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {pickerOpen === "music" && (
              <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ padding: 12, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14 }}>
                  <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 700, color: t.text, marginBottom: 8 }}>Add audio you have rights to use</div>
                  <input ref={audioInputRef} type="file" accept="audio/mpeg,audio/mp4,audio/ogg,audio/webm" onChange={handleAudioFile} style={{ display: "none" }} />
                  <input value={soundTitle} onChange={(event) => setSoundTitle(event.target.value)} placeholder="Sound title" maxLength={120} style={{ width: "100%", marginBottom: 7, padding: "9px 10px", borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, background: t.bg, color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 12 }} />
                  <input value={soundArtist} onChange={(event) => setSoundArtist(event.target.value)} placeholder="Artist / creator" maxLength={120} style={{ width: "100%", marginBottom: 7, padding: "9px 10px", borderRadius: 9, border: `1px solid ${t.surfaceBorder}`, background: t.bg, color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 12 }} />
                  <label style={{ display: "flex", alignItems: "flex-start", gap: 7, margin: "8px 0", fontFamily: "'Inter', sans-serif", fontSize: 10.5, lineHeight: 1.4, color: t.textDim }}>
                    <input type="checkbox" checked={soundRightsConfirmed} onChange={(event) => setSoundRightsConfirmed(event.target.checked)} />
                    I own this audio or have permission to publish and allow others to reuse it.
                  </label>
                  <button onClick={() => soundRightsConfirmed ? audioInputRef.current?.click() : window.alert("Confirm your rights to use this audio first.")} style={{ width: "100%", padding: 9, border: "none", borderRadius: 9, background: t.accent2, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>Choose audio</button>
                  {music?.audioUrl && <audio controls preload="none" src={music.audioUrl} aria-label={`Preview ${music.title}`} style={{ width: "100%", marginTop: 8, height: 34 }} />}
                </div>
                {availableSounds.filter((post) => post.music?.reusable && post.music.audioUrl).map((post) => (
                  <div key={post.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: 10, background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12 }}>
                    <Radio size={15} color={t.accent2} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600, color: t.text }}>{post.music.title}</div>
                      <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 10.5, color: t.textDim }}>@{post.user} · {post.music.artist}</div>
                    </div>
                    <button onClick={() => { setMusic({ ...post.music, licenseConfirmed: true }); setTemplateOutput(null); setPickerOpen(null); }} style={{ padding: "6px 9px", border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, background: "transparent", color: t.accent, fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 10.5, cursor: "pointer" }}>Use sound</button>
                  </div>
                ))}
                {availableSounds.filter((post) => post.music?.reusable && post.music.audioUrl).length === 0 && <div style={{ padding: 10, fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>No reusable sounds are available yet. Sounds appear here when creators share licensed audio on their posts.</div>}
              </div>
            )}

            {pickerOpen === "location" && (
              <div style={{ marginTop: 14 }}>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Search location…"
                  style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "10px 13px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, outline: "none", marginBottom: 8 }}
                />
                <div style={{ background: t.surface, border: `1px solid ${t.surfaceBorder}`, borderRadius: 14, overflow: "hidden" }}>
                  {LOCATION_SUGGESTIONS.filter((l) => l.toLowerCase().includes(location.toLowerCase())).map((l) => (
                    <button key={l} onClick={() => { setLocation(l); setPickerOpen(null); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "none", border: "none", borderBottom: `1px solid ${t.divider}`, cursor: "pointer", textAlign: "left" }}>
                      <MapPin size={14} color={t.textDim} />
                      <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.text }}>{l}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}


function EditProfileModal({ profile, onSave, onCancel, t }) {
  const [name, setName] = useState(profile.name);
  const [username, setUsername] = useState(profile.username);
  const [bio, setBio] = useState(profile.bio);
  const [avatarGrad, setAvatarGrad] = useState(profile.avatarGrad || AVATAR_GRAD_OPTIONS[0]);
  const [coverGrad, setCoverGrad] = useState(profile.coverGrad || COVER_GRAD_OPTIONS[0]);
  const [avatarImage, setAvatarImage] = useState(profile.avatarImage || null);
  const [coverImage, setCoverImage] = useState(profile.coverImage || null);
  const avatarInputRef = useRef(null);
  const coverInputRef = useRef(null);

  const fieldStyle = {
    width: "100%",
    border: `1px solid ${t.surfaceBorder}`,
    background: t.surface,
    borderRadius: 12,
    padding: "10px 13px",
    fontFamily: "'Inter', sans-serif",
    fontSize: 13.5,
    color: t.text,
    outline: "none",
    marginBottom: 14,
  };
  const isSameGrad = (a, b) => a[0] === b[0] && a[1] === b[1];

  const handleFile = (e, setImage) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 90, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ width: "100%", maxHeight: "86%", overflowY: "auto", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: "20px 20px calc(24px + env(safe-area-inset-bottom))", border: `1px solid ${t.surfaceBorder}` }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: t.surfaceBorder, margin: "0 auto 16px" }} />
        <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 17, color: t.text, marginBottom: 16 }}>Edit profile</div>

        {/* live preview */}
        <div style={{ borderRadius: 16, overflow: "hidden", border: `1px solid ${t.surfaceBorder}`, marginBottom: 18 }}>
          <div style={{ height: 64, background: coverImage ? `center / cover no-repeat url(${coverImage})` : `linear-gradient(120deg, ${coverGrad[0]}55, ${coverGrad[1]}33)` }} />
          <div style={{ padding: "0 14px 14px", marginTop: -26 }}>
            <div style={{ borderRadius: "50%", border: `3px solid ${t.bg}`, width: "fit-content" }}>
              <Avatar initials="YOU" grad={avatarGrad} image={avatarImage} size={54} t={t} />
            </div>
          </div>
        </div>

        <input ref={avatarInputRef} type="file" accept="image/*" onChange={(e) => handleFile(e, setAvatarImage)} style={{ display: "none" }} />
        <input ref={coverInputRef} type="file" accept="image/*" onChange={(e) => handleFile(e, setCoverImage)} style={{ display: "none" }} />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim }}>Profile picture</label>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => avatarInputRef.current?.click()} style={{ display: "flex", alignItems: "center", gap: 5, background: "none", border: "none", cursor: "pointer" }}>
              <ImageIcon size={13} color={t.accent} />
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.accent }}>Upload photo</span>
            </button>
            {avatarImage && (
              <button onClick={() => setAvatarImage(null)} style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim }}>
                Remove
              </button>
            )}
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, marginBottom: 18, flexWrap: "wrap" }}>
          {AVATAR_GRAD_OPTIONS.map((g, i) => (
            <button
              key={i}
              onClick={() => { setAvatarGrad(g); setAvatarImage(null); }}
              style={{
                width: 44,
                height: 44,
                borderRadius: "50%",
                border: !avatarImage && isSameGrad(avatarGrad, g) ? `2.5px solid ${t.accent}` : "2.5px solid transparent",
                padding: 2,
                background: "none",
                cursor: "pointer",
              }}
            >
              <div style={{ width: "100%", height: "100%", borderRadius: "50%", background: `linear-gradient(135deg, ${g[0]}, ${g[1]})`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                {!avatarImage && isSameGrad(avatarGrad, g) && <Check size={16} color="#fff" />}
              </div>
            </button>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim }}>Cover photo</label>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => coverInputRef.current?.click()} style={{ display: "flex", alignItems: "center", gap: 5, background: "none", border: "none", cursor: "pointer" }}>
              <ImageIcon size={13} color={t.accent} />
              <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.accent }}>Upload photo</span>
            </button>
            {coverImage && (
              <button onClick={() => setCoverImage(null)} style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim }}>
                Remove
              </button>
            )}
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, marginBottom: 18, flexWrap: "wrap" }}>
          {COVER_GRAD_OPTIONS.map((g, i) => (
            <button
              key={i}
              onClick={() => { setCoverGrad(g); setCoverImage(null); }}
              style={{
                width: 62,
                height: 40,
                borderRadius: 10,
                border: !coverImage && isSameGrad(coverGrad, g) ? `2.5px solid ${t.accent}` : `2.5px solid transparent`,
                padding: 0,
                overflow: "hidden",
                cursor: "pointer",
                background: `linear-gradient(120deg, ${g[0]}, ${g[1]})`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {!coverImage && isSameGrad(coverGrad, g) && <Check size={15} color="#fff" />}
            </button>
          ))}
        </div>

        <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} style={fieldStyle} />

        <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Username</label>
        <input value={username} onChange={(e) => setUsername(e.target.value)} style={fieldStyle} />

        <label style={{ fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, color: t.textDim, marginBottom: 6, display: "block" }}>Bio</label>
        <textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={3} style={{ ...fieldStyle, resize: "none", fontFamily: "'Inter', sans-serif" }} />

        <button
          onClick={() => onSave({ name: name.trim() || profile.name, username: username.trim() || profile.username, bio, avatarGrad, coverGrad, avatarImage, coverImage })}
          style={{ width: "100%", padding: "13px 0", borderRadius: 14, border: "none", cursor: "pointer", marginBottom: 10, background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14 }}
        >
          Save changes
        </button>
        <button onClick={onCancel} style={{ width: "100%", padding: "13px 0", borderRadius: 14, border: `1px solid ${t.surfaceBorder}`, cursor: "pointer", background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 14 }}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ConnectionsSheet({ title, users, onClose, onOpenProfile, t }) {
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 80, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={onClose}>
      <div onClick={(event) => event.stopPropagation()} style={{ width: "100%", maxHeight: "70%", overflowY: "auto", background: t.bg, backgroundImage: t.bgGradient, borderTopLeftRadius: 22, borderTopRightRadius: 22, border: `1px solid ${t.surfaceBorder}`, padding: "14px 18px calc(20px + env(safe-area-inset-bottom))" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>{title}</span>
          <button onClick={onClose} style={{ background: "none", border: "none", color: t.textDim, cursor: "pointer", display: "flex" }}><X size={18} /></button>
        </div>
        {users.length === 0 && <div style={{ padding: "22px 0", color: t.textDim, textAlign: "center", fontFamily: "'Inter', sans-serif", fontSize: 12 }}>No accounts here yet.</div>}
        {users.map((user) => (
          <button key={user.id} onClick={() => { onClose(); onOpenProfile(user); }} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "9px 0", border: "none", borderBottom: `1px solid ${t.divider}`, background: "none", cursor: "pointer", textAlign: "left" }}>
            <Avatar initials={user.initials} grad={user.grad} image={user.avatarImage} size={38} t={t} />
            <span style={{ color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 13 }}>{user.username}<small style={{ display: "block", color: t.textDim, marginTop: 2 }}>{user.name}</small></span>
          </button>
        ))}
      </div>
    </div>
  );
}

function CreatorStudio({ t, onGoLive, onWatchLive, onBack }) {
  const [status, setStatus] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [live, setLive] = useState([]);
  const [adminOverview, setAdminOverview] = useState(null);
  const [adminApplications, setAdminApplications] = useState([]);
  const [reviewNotes, setReviewNotes] = useState({});
  const [reviewingApplication, setReviewingApplication] = useState(null);
  const [statement, setStatement] = useState("");
  const [applicationBusy, setApplicationBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [coins, setCoins] = useState(100);
  const [withdrawal, setWithdrawal] = useState({ amount: "", accountName: "", accountNumber: "", bankCode: "" });
  const [withdrawalBusy, setWithdrawalBusy] = useState(false);

  const refresh = async () => {
    const [creatorStatus, creatorAnalytics, creatorWallet, liveData] = await Promise.all([
      apiRequest("/api/creator/status"),
      apiRequest("/api/creator/analytics"),
      apiRequest("/api/creator/wallet"),
      apiRequest("/api/creator/live"),
    ]);
    setStatus(creatorStatus);
    setAnalytics(creatorAnalytics);
    setWallet(creatorWallet);
    setLive(liveData.broadcasts);
    try {
      const admin = await apiRequest("/api/admin/creator/overview");
      setAdminOverview(admin);
      const applications = await apiRequest("/api/admin/creator/applications");
      setAdminApplications(applications.applications || []);
    } catch (adminError) {
      if (!/Administrator access is required/.test(adminError.message)) throw adminError;
      setAdminOverview(null);
      setAdminApplications([]);
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiRequest("/api/creator/status"),
      apiRequest("/api/creator/analytics"),
      apiRequest("/api/creator/wallet"),
      apiRequest("/api/creator/live"),
    ]).then(([creatorStatus, creatorAnalytics, creatorWallet, liveData]) => {
      if (cancelled) return;
      setStatus(creatorStatus);
      setAnalytics(creatorAnalytics);
      setWallet(creatorWallet);
      setLive(liveData.broadcasts);
    }).catch((requestError) => {
      if (!cancelled) setError(requestError.message);
    });
    apiRequest("/api/admin/creator/overview")
      .then(async (admin) => {
        if (cancelled) return;
        setAdminOverview(admin);
        const applications = await apiRequest("/api/admin/creator/applications");
        if (!cancelled) setAdminApplications(applications.applications || []);
      })
      .catch((requestError) => {
        if (!cancelled && !/Administrator access is required/.test(requestError.message)) setError(requestError.message);
      });
    return () => { cancelled = true; };
  }, []);

  const apply = async () => {
    setApplicationBusy(true);
    setError("");
    try {
      const result = await apiRequest("/api/creator/applications", {
        method: "POST",
        body: JSON.stringify({ statement }),
      });
      setNotice(result.message);
      setStatement("");
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setApplicationBusy(false);
    }
  };

  const purchaseCoins = async () => {
    setError("");
    setNotice("");
    try {
      const order = await apiRequest("/api/creator/wallet/gift-orders", {
        method: "POST",
        body: JSON.stringify({ coins }),
      });
      window.location.assign(order.authorizationUrl);
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const requestWithdrawal = async () => {
    setWithdrawalBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await apiRequest("/api/creator/wallet/withdrawals", {
        method: "POST",
        body: JSON.stringify({
          amountMinor: Math.round(Number(withdrawal.amount) * 100),
          accountName: withdrawal.accountName,
          accountNumber: withdrawal.accountNumber,
          bankCode: withdrawal.bankCode,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      setNotice(`Withdrawal ${result.withdrawalId} is ${result.status}; completion will only be confirmed by the payout provider.`);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setWithdrawalBusy(false);
    }
  };

  const reviewApplication = async (application, approved) => {
    setReviewingApplication(application.id);
    setError("");
    try {
      const note = (reviewNotes[application.id] || "").trim();
      await apiRequest(`/api/admin/creator/applications/${application.id}/review`, {
        method: "POST",
        body: JSON.stringify(approved ? {
          status: "approved",
          identityStatus: "verified",
          communityStatus: "compliant",
          reason: "",
          verificationNote: note,
        } : {
          status: "rejected",
          identityStatus: "rejected",
          communityStatus: "restricted",
          reason: note,
        }),
      });
      setNotice(approved ? "Creator application approved and review audited." : "Creator application rejected and review audited.");
      await refresh();
    } catch (reviewError) {
      setError(reviewError.message);
    } finally {
      setReviewingApplication(null);
    }
  };

  const currency = analytics?.currency || wallet?.currency || "NGN";
  const minorToMoney = (amount) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format((Number(amount) || 0) / 100);
  const cardStyle = { padding: 14, borderRadius: 14, background: t.surface, border: `1px solid ${t.surfaceBorder}` };
  const labelStyle = { fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim };
  const valueStyle = { fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 19, color: t.text, marginTop: 5 };

  return (
    <div style={{ padding: "14px 16px 30px", display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between" }}>
        <div>
          <button onClick={onBack} aria-label="Back to profile" style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 5, padding: 0, border: "none", background: "none", color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 12, cursor: "pointer" }}><ChevronLeft size={16} /> Back to profile</button>
          <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 20, color: t.text }}>Creator Studio</div>
          <div style={labelStyle}>Views and rewards are reported only after server validation and real funding.</div>
        </div>
        <button onClick={() => refresh().catch((refreshError) => setError(refreshError.message))} aria-label="Refresh creator dashboard" style={{ background: "none", border: "none", padding: 8, cursor: "pointer" }}>
          <RefreshCcw size={17} color={t.accent} />
        </button>
      </div>

      {error && <div role="alert" style={{ ...cardStyle, color: "#e34c4c", fontFamily: "'Inter', sans-serif", fontSize: 12 }}>{error}</div>}
      {notice && <div role="status" style={{ ...cardStyle, color: t.accent, fontFamily: "'Inter', sans-serif", fontSize: 12 }}>{notice}</div>}

      <div style={{ ...cardStyle, display: "flex", alignItems: "center", gap: 12 }}>
        <ShieldCheck size={21} color={status?.eligibility?.eligible ? "#2AA876" : t.accent} />
        <div style={{ flex: 1 }}>
          <div style={{ fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, color: t.text }}>
            Monetization: {status?.eligibility?.eligible ? "Eligible" : status?.eligibility?.status || "Checking"}
          </div>
          <div style={{ ...labelStyle, marginTop: 4 }}>
            {status?.eligibility?.reasons?.length ? status.eligibility.reasons.join(" ") : "Eligible rewards still require verified, funded revenue."}
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        {[
          ["Total video views", analytics?.views],
          ["Qualified views", analytics?.qualified_views],
          ["Likes · comments", `${analytics?.likes ?? 0} · ${analytics?.comments ?? 0}`],
          ["Shares · new followers", `${analytics?.shares ?? 0} · ${analytics?.followerGrowth30d ?? 0}`],
          ["Estimated rewards", minorToMoney(analytics?.estimatedRewardsMinor)],
          ["Confirmed rewards", minorToMoney(analytics?.confirmedRewardsMinor)],
        ].map(([label, value]) => (
          <div key={label} style={cardStyle}>
            <div style={labelStyle}>{label}</div>
            <div style={valueStyle}>{value ?? "—"}</div>
          </div>
        ))}
      </div>

      {status?.eligibility?.status !== "pending" && status?.eligibility?.status !== "approved" && (
        <div style={cardStyle}>
          <div style={{ fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, color: t.text, marginBottom: 8 }}>Apply to the Creator Rewards program</div>
          <textarea value={statement} onChange={(event) => setStatement(event.target.value)} maxLength={2000} placeholder="Tell us about the original videos you create." style={{ width: "100%", minHeight: 72, resize: "vertical", border: `1px solid ${t.surfaceBorder}`, borderRadius: 10, background: t.bg, color: t.text, padding: 10, font: "12px Inter, sans-serif" }} />
          <button disabled={applicationBusy} onClick={apply} style={{ marginTop: 9, border: 0, borderRadius: 10, background: t.accent, color: "#fff", font: "600 12px Inter, sans-serif", padding: "10px 14px", opacity: applicationBusy ? 0.6 : 1 }}>
            {applicationBusy ? "Submitting…" : "Submit application"}
          </button>
        </div>
      )}

      <div style={cardStyle}>
        <div style={{ fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, color: t.text }}>LIVE</div>
        <div style={{ ...labelStyle, margin: "5px 0 9px" }}>
          {status?.providers?.live ? "LiveKit streaming is configured." : "LiveKit is not configured. Streams cannot start or be watched until the service credentials are added."}
        </div>
        <button disabled={!status?.providers?.live} onClick={onGoLive} style={{ border: 0, borderRadius: 10, background: "#e43f4f", color: "#fff", font: "600 12px Inter, sans-serif", padding: "10px 14px", opacity: status?.providers?.live ? 1 : 0.5 }}>
          <Radio size={14} style={{ verticalAlign: "middle", marginRight: 6 }} />Start LIVE
        </button>
        {live.map((broadcast) => (
          <button key={broadcast.id} onClick={() => onWatchLive(broadcast)} style={{ display: "block", width: "100%", marginTop: 8, padding: 10, background: t.bg, border: `1px solid ${t.surfaceBorder}`, borderRadius: 10, textAlign: "left", color: t.text, font: "12px Inter, sans-serif", cursor: "pointer" }}>
            🔴 @{broadcast.creator.username} · {broadcast.title} · {broadcast.viewers} watching
          </button>
        ))}
      </div>

      <div style={cardStyle}>
        <div style={{ fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, color: t.text }}>Gift wallet & payouts</div>
        <div style={{ ...labelStyle, margin: "5px 0 10px" }}>
          {wallet ? `${wallet.virtualGiftCoins} virtual gift coins · ${minorToMoney(wallet.availableMinor)} confirmed withdrawable · ${minorToMoney(wallet.pendingMinor)} pending` : "Loading wallet"}
        </div>
        <div style={{ ...labelStyle, marginBottom: 8 }}>
          Coins are virtual items, not cash. Sending gifts does not currently create creator cash earnings. Payouts remain pending until confirmed by Paystack.
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <select value={coins} onChange={(event) => setCoins(Number(event.target.value))} style={{ flex: 1, minWidth: 0, border: `1px solid ${t.surfaceBorder}`, borderRadius: 9, padding: 8, background: t.bg, color: t.text }}>
            {[100, 500, 1000].map((amount) => (
              <option key={amount} value={amount}>
                {amount} coins{wallet?.giftCoinPriceMinor ? ` · ${minorToMoney(amount * wallet.giftCoinPriceMinor)}` : ""}
              </option>
            ))}
          </select>
          <button disabled={!status?.providers?.gifts} onClick={purchaseCoins} style={{ border: 0, borderRadius: 9, padding: "8px 12px", background: t.accent, color: "#fff", opacity: status?.providers?.gifts ? 1 : 0.5, font: "600 11px Inter, sans-serif" }}>Buy coins</button>
        </div>
        {!status?.providers?.gifts && <div style={{ ...labelStyle, marginTop: 6 }}>Gift checkout requires an approved Paystack account and configured coin pricing.</div>}
        <div style={{ ...labelStyle, marginTop: 10 }}>Minimum withdrawal: {minorToMoney(wallet?.minimumWithdrawalMinor)} · NGN bank transfers · identity verification required. Converse does not deduct a platform fee; provider/bank charges may apply.</div>
        <div style={{ display: "grid", gap: 7, marginTop: 9 }}>
          {[
            ["amount", "Withdrawal amount (NGN)", "number"],
            ["accountName", "Account holder name", "text"],
            ["accountNumber", "10-digit account number", "text"],
            ["bankCode", "Paystack bank code", "text"],
          ].map(([key, placeholder, type]) => (
            <input key={key} type={type} value={withdrawal[key]} onChange={(event) => setWithdrawal((current) => ({ ...current, [key]: event.target.value }))} placeholder={placeholder} style={{ border: `1px solid ${t.surfaceBorder}`, borderRadius: 9, padding: 9, background: t.bg, color: t.text }} />
          ))}
        </div>
        <button disabled={!wallet?.withdrawalConfigured || withdrawalBusy} onClick={requestWithdrawal} style={{ marginTop: 9, border: 0, borderRadius: 9, padding: "9px 12px", background: t.accent, color: "#fff", opacity: wallet?.withdrawalConfigured && !withdrawalBusy ? 1 : 0.5, font: "600 11px Inter, sans-serif" }}>
          {withdrawalBusy ? "Submitting…" : "Request withdrawal"}
        </button>
        {wallet?.history?.map((item) => <div key={item.id} style={{ ...labelStyle, borderTop: `1px solid ${t.divider}`, paddingTop: 7, marginTop: 7 }}>{minorToMoney(item.amount_minor)} · {item.status} · {item.destination_masked}</div>)}
      </div>

      {adminOverview && (
        <div style={cardStyle}>
          <div style={{ fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 13, color: t.text }}>Administrator overview</div>
          <div style={{ ...labelStyle, marginTop: 6 }}>
            {adminOverview.users} users · {adminOverview.videos} videos · {adminOverview.live} LIVE now · {adminOverview.qualifiedViews} qualified views
          </div>
          <div style={{ ...labelStyle, marginTop: 4 }}>Pending/reversed payout review: {adminOverview.withdrawals?.filter((item) => item.status !== "completed").reduce((sum, item) => sum + item.count, 0) || 0} · report/audit details require admin review.</div>
          <div style={{ marginTop: 12, font: "700 12px Inter, sans-serif", color: t.text }}>Creator applications</div>
          {adminApplications.filter((application) => application.status === "pending").map((application) => (
            <div key={application.id} style={{ marginTop: 9, paddingTop: 9, borderTop: `1px solid ${t.divider}` }}>
              <div style={{ font: "600 12px Inter, sans-serif", color: t.text }}>@{application.username} · {application.followers} followers · {application.qualified_views} qualified views</div>
              <div style={{ ...labelStyle, marginTop: 4 }}>{application.statement || "No application statement."}</div>
              <input
                value={reviewNotes[application.id] || ""}
                onChange={(event) => setReviewNotes((previous) => ({ ...previous, [application.id]: event.target.value }))}
                placeholder="Review reason, or verification method and audit reference (required)"
                maxLength={1000}
                style={{ width: "100%", marginTop: 7, border: `1px solid ${t.surfaceBorder}`, borderRadius: 8, padding: 8, background: t.bg, color: t.text, font: "11px Inter, sans-serif" }}
              />
              <div style={{ display: "flex", gap: 7, marginTop: 7 }}>
                <button disabled={reviewingApplication === application.id || (reviewNotes[application.id] || "").trim().length < 12} onClick={() => reviewApplication(application, true)} style={{ border: 0, borderRadius: 8, padding: "7px 10px", background: "#2a9b70", color: "#fff", font: "600 10px Inter, sans-serif" }}>{reviewingApplication === application.id ? "Saving…" : "Approve after verification"}</button>
                <button disabled={reviewingApplication === application.id || (reviewNotes[application.id] || "").trim().length < 3} onClick={() => reviewApplication(application, false)} style={{ border: "1px solid #e45b5b", borderRadius: 8, padding: "7px 10px", background: "transparent", color: "#e45b5b", font: "600 10px Inter, sans-serif" }}>Reject</button>
              </div>
            </div>
          ))}
          {!adminApplications.some((application) => application.status === "pending") && <div style={{ ...labelStyle, marginTop: 6 }}>No pending applications.</div>}
        </div>
      )}
    </div>
  );
}

function ProfileScreen({ profile, posts, onNewPost, onEditPost, onDeletePost, onSaveProfile, onLoadConnections, onOpenProfile, onRegisterPasskey, onOpenSettings, onPreviewImage, t }) {
  const [tab, setTab] = useState("posts");
  const [editing, setEditing] = useState(false);
  const [selectedPost, setSelectedPost] = useState(null);
  const [toast, setToast] = useState("");
  const [connectionsSheet, setConnectionsSheet] = useState(null);
  const myPosts = posts.filter((p) => p.user === profile.username);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1600);
  };

  const tabs = [
    { key: "posts", label: "Posts", icon: ImageIcon },
    { key: "reels", label: "Reels", icon: Film },
    { key: "tagged", label: "Tagged", icon: AtSign },
  ];

  return (
    <div style={{ position: "relative" }}>
      {/* cover */}
      <div
        onClick={() => profile.coverImage && onPreviewImage(profile.coverImage, `${profile.username}'s cover photo`)}
        aria-label={profile.coverImage ? "View cover photo" : "Add cover photo"}
        style={{
          display: "block",
          width: "100%",
          height: 92,
          border: "none",
          cursor: profile.coverImage ? "zoom-in" : "default",
          padding: 0,
          position: "relative",
          background: profile.coverImage ? `center / cover no-repeat url(${profile.coverImage})` : `linear-gradient(120deg, ${profile.coverGrad[0]}55, ${profile.coverGrad[1]}33)`,
        }}
      >
        <button type="button" aria-label="Edit cover photo" onClick={(event) => { event.stopPropagation(); setEditing(true); }} style={{ position: "absolute", bottom: 8, right: 10, width: 30, height: 30, border: "none", borderRadius: "50%", background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
          <Camera size={12} color="#fff" />
        </button>
      </div>

      <div style={{ padding: "0 18px" }}>
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginTop: -38 }}>
          <div onClick={() => profile.avatarImage && onPreviewImage(profile.avatarImage, `${profile.username}'s profile photo`)} aria-label="View profile photo" style={{ position: "relative", background: "none", border: "none", cursor: profile.avatarImage ? "zoom-in" : "default", padding: 0, borderRadius: "50%" }}>
            <div style={{ borderRadius: "50%", border: `4px solid ${t.bg}` }}>
              <Avatar initials="YOU" grad={profile.avatarGrad} image={profile.avatarImage} size={82} t={t} />
            </div>
            <button type="button" aria-label="Edit profile photo" onClick={(event) => { event.stopPropagation(); setEditing(true); }} style={{ position: "absolute", bottom: 2, right: 2, width: 24, height: 24, borderRadius: "50%", background: t.accent, border: `2px solid ${t.bg}`, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
              <Camera size={11} color="#fff" />
            </button>
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
            <button
              onClick={onNewPost}
              style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 20, border: "none", background: `linear-gradient(135deg, ${t.accent}, #FF3D6A)`, color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}
            >
              <Plus size={14} /> New post
            </button>
            <button
              onClick={() => setEditing(true)}
              style={{ padding: "8px 16px", borderRadius: 20, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 12.5, cursor: "pointer" }}
            >
              Edit profile
            </button>
            <button
              onClick={onOpenSettings}
              aria-label="Settings"
              title="Settings"
              style={{ width: 36, height: 36, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, cursor: "pointer" }}
            >
              <Settings size={16} />
            </button>
          </div>
        </div>

        <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 18, color: t.text }}>{profile.name}</span>
          <VerifiedDot kind={profile.verified} />
        </div>
        <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim, marginTop: 1 }}>@{profile.username}</div>
        <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, marginTop: 8, lineHeight: 1.5 }}>{profile.bio}</div>

        <div style={{ display: "flex", gap: 22, marginTop: 14 }}>
          {[
            { label: "Posts", value: myPosts.length },
            { label: "Followers", value: profile.followers },
            { label: "Following", value: profile.following },
          ].map((s) => (
            <button key={s.label} onClick={async () => {
              if (s.label === "Posts") return;
              try {
                const kind = s.label.toLowerCase();
                const users = await onLoadConnections(profile.id, kind);
                setConnectionsSheet({ title: s.label, users });
              } catch (error) {
                showToast(error.message);
              }
            }} style={{ background: "none", border: "none", cursor: s.label === "Posts" ? "default" : "pointer", padding: 0, textAlign: "left" }}>
              <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 15, color: t.text }}>{s.value.toLocaleString ? s.value.toLocaleString() : s.value}</div>
              <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>{s.label}</div>
            </button>
          ))}
        </div>
        <button onClick={async () => {
          try {
            await onRegisterPasskey();
            showToast("Passkey added. Use Face ID, fingerprint, or your device PIN to sign in.");
          } catch (error) {
            showToast(error.message);
          }
        }} style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 12, padding: "8px 11px", borderRadius: 12, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>
          <Fingerprint size={15} color={t.accent} /> Set up Face ID / passkey
        </button>
        {/* tabs */}
        <div style={{ display: "flex", marginTop: 18, borderBottom: `1px solid ${t.divider}` }}>
          {tabs.map((tb) => {
            const Icon = tb.icon;
            const isActive = tab === tb.key;
            return (
              <button
                key={tb.key}
                onClick={() => setTab(tb.key)}
                style={{
                  flex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  padding: "10px 0",
                  background: "none",
                  border: "none",
                  borderBottom: isActive ? `2px solid ${t.accent}` : "2px solid transparent",
                  cursor: "pointer",
                }}
              >
                <Icon size={14} color={isActive ? t.accent : t.textDim} />
                <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600, color: isActive ? t.accent : t.textDim }}>{tb.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {tab === "posts" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 2, padding: "2px 0 20px" }}>
          {myPosts.map((p) => (
            <div key={p.id} style={{ position: "relative", aspectRatio: "1/1" }}>
              <button
                onClick={() => setSelectedPost(p)}
                style={{
                  width: "100%",
                  height: "100%",
                  position: "relative",
                  background: p.video ? "#000" : p.image ? `center / cover no-repeat url(${p.image})` : `linear-gradient(155deg, ${(p.grad || ["#2b2118", "#5a3a22", "#FF9A56"])[0]}, ${(p.grad || ["#2b2118", "#5a3a22"])[1]} 55%, ${(p.grad || ["#2b2118", "#5a3a22", "#FF9A56"])[2] || "#FF9A56"})`,
                  filter: p.filterCss || "none",
                  border: "none",
                  cursor: "pointer",
                  padding: 0,
                  overflow: "hidden",
                }}
              >
                {p.video && <video src={p.video} style={{ width: "100%", height: "100%", objectFit: "contain", background: "#000" }} />}
                {p.video && <Play size={14} color="rgba(255,255,255,0.9)" fill="rgba(255,255,255,0.9)" style={{ position: "absolute", top: 6, left: 6 }} />}
                <div style={{ position: "absolute", top: 6, right: 6, width: 20, height: 20, borderRadius: "50%", background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Eye size={11} color="#fff" />
                </div>
              </button>
            </div>
          ))}
          {myPosts.length === 0 && <div style={{ gridColumn: "1 / -1", padding: "22px 16px", textAlign: "center", fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim }}>Your posts will appear here.</div>}
        </div>
      )}
      {tab === "reels" && <StubScreen icon={Film} title="No reels yet" body="Short videos you post will show up in this grid." t={t} />}
      {tab === "tagged" && <StubScreen icon={AtSign} title="No tagged posts yet" body="Posts other people tag you in will appear here." t={t} />}

      {editing && (
        <EditProfileModal
          profile={profile}
          onCancel={() => setEditing(false)}
          onSave={async (updated) => {
            try {
              await onSaveProfile(updated);
              setEditing(false);
              showToast("Profile updated");
            } catch (error) {
              showToast(error.message);
            }
          }}
          t={t}
        />
      )}

      {connectionsSheet && <ConnectionsSheet title={connectionsSheet.title} users={connectionsSheet.users} onClose={() => setConnectionsSheet(null)} onOpenProfile={onOpenProfile} t={t} />}

      {selectedPost && (
        <div role="dialog" aria-modal="true" aria-label="Post details" style={{ position: "absolute", inset: 0, zIndex: 80, display: "flex", flexDirection: "column", justifyContent: "center", padding: 18, background: "rgba(0,0,0,0.78)" }} onClick={() => setSelectedPost(null)}>
          <div onClick={(event) => event.stopPropagation()} style={{ width: "100%", maxHeight: "90%", overflowY: "auto", borderRadius: 18, background: t.bg, border: `1px solid ${t.surfaceBorder}`, boxShadow: t.shadow }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px" }}>
              <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, color: t.text }}>Your post</span>
              <button aria-label="Close post" onClick={() => setSelectedPost(null)} style={{ display: "flex", border: 0, background: "none", cursor: "pointer", padding: 4 }}><X size={18} color={t.textDim} /></button>
            </div>
            {selectedPost.media?.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {selectedPost.media.map((media, index) => media.isVideo
                  ? <video key={`${selectedPost.id}-${index}`} src={media.dataUrl} controls playsInline style={{ display: "block", width: "100%", maxHeight: "55vh", background: "#000", objectFit: "contain" }} />
                  : <img key={`${selectedPost.id}-${index}`} src={media.dataUrl} alt={`Post media ${index + 1}`} style={{ display: "block", width: "100%", maxHeight: "55vh", objectFit: "contain", background: "#111" }} />)}
              </div>
            ) : (
              <div style={{ minHeight: 150, display: "grid", placeItems: "center", padding: 24, background: `linear-gradient(145deg, ${t.accent}22, ${t.surface})`, color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 15, textAlign: "center", whiteSpace: "pre-wrap" }}>{selectedPost.caption || "Text post"}</div>
            )}
            <div style={{ padding: 14 }}>
              {selectedPost.caption && selectedPost.media?.length > 0 && <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 14, color: t.text, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{selectedPost.caption}</div>}
              {selectedPost.location && <div style={{ marginTop: 8, fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.textDim }}>{selectedPost.location}</div>}
              <div style={{ display: "flex", gap: 9, marginTop: 14 }}>
                <button onClick={() => { const postId = selectedPost.id; setSelectedPost(null); onEditPost(postId); }} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: 11, border: `1px solid ${t.surfaceBorder}`, borderRadius: 12, background: t.surface, color: t.text, cursor: "pointer", fontFamily: "'Inter', sans-serif", fontWeight: 600 }}><Pencil size={14} /> Edit post</button>
                <button onClick={() => { const postId = selectedPost.id; setSelectedPost(null); onDeletePost(postId); }} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: "11px 14px", border: "1px solid rgba(255,77,77,0.35)", borderRadius: 12, background: "rgba(255,77,77,0.1)", color: "#FF6B6B", cursor: "pointer", fontFamily: "'Inter', sans-serif", fontWeight: 600 }}><Trash2 size={14} /> Delete</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div style={{ position: "absolute", bottom: 14, left: "50%", transform: "translateX(-50%)", background: t.surfaceStrong, border: `1px solid ${t.surfaceBorder}`, backdropFilter: "blur(14px)", padding: "9px 16px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.text, whiteSpace: "nowrap", boxShadow: t.shadow, zIndex: 40 }}>
          {toast}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------
   OTHER USER'S PROFILE
--------------------------------------------------------- */
function OtherProfileScreen({ user, onBack, onMessage, onToggleFollow, onLoadConnections, onOpenProfile, onPreviewImage, t }) {
  const [following, setFollowing] = useState(user.isFollowing || false);
  const [requested, setRequested] = useState(user.followRequestPending || false);
  const [tab, setTab] = useState("posts");
  const [toast, setToast] = useState("");
  const [connectionsSheet, setConnectionsSheet] = useState(null);
  const [selectedPost, setSelectedPost] = useState(null);
  const userPosts = user.posts || [];
  useEffect(() => {
    setFollowing(user.isFollowing || false);
    setRequested(user.followRequestPending || false);
  }, [user.id, user.isFollowing, user.followRequestPending]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 1600);
  };

  const tabs = [
    { key: "posts", label: "Posts", icon: ImageIcon },
    { key: "reels", label: "Reels", icon: Film },
    { key: "tagged", label: "Tagged", icon: AtSign },
  ];

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 65, background: t.bg, backgroundImage: t.bgGradient, display: "flex", flexDirection: "column" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "16px 16px 12px",
          background: t.surfaceStrong,
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          borderBottom: `1px solid ${t.divider}`,
        }}
      >
        <button onClick={onBack} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}>
          <ChevronLeft size={22} color={t.text} />
        </button>
        <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 16, color: t.text }}>{user.username}</span>
      </div>

      <div style={{ flex: 1, overflowY: "auto" }}>
        <button onClick={() => user.coverImage && onPreviewImage(user.coverImage, `${user.username}'s cover photo`)} aria-label="View cover photo" style={{ display: "block", width: "100%", height: 84, padding: 0, border: "none", cursor: user.coverImage ? "zoom-in" : "default", background: user.coverImage ? `center / cover no-repeat url(${user.coverImage})` : `linear-gradient(120deg, ${user.grad[0]}33, ${user.grad[1]}22)` }} />

        <div style={{ padding: "0 18px" }}>
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginTop: -36 }}>
            <button onClick={() => user.avatarImage && onPreviewImage(user.avatarImage, `${user.username}'s profile photo`)} aria-label="View profile photo" style={{ borderRadius: "50%", border: `4px solid ${t.bg}`, padding: 0, background: "none", cursor: user.avatarImage ? "zoom-in" : "default" }}>
              <Avatar initials={user.initials} grad={user.grad} image={user.avatarImage} size={78} t={t} />
            </button>
            <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
              <button
                onClick={onMessage}
                style={{ padding: "8px 14px", borderRadius: 20, border: `1px solid ${t.surfaceBorder}`, background: t.surface, color: t.text, fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 12.5, cursor: "pointer" }}
              >
                Message
              </button>
              <button
                onClick={async () => {
                  try {
                    const updated = await onToggleFollow({ ...user, isFollowing: following, followRequestPending: requested });
                    setFollowing(updated.following);
                    setRequested(updated.requested);
                  } catch (error) {
                    showToast(error.message);
                  }
                }}
                style={{
                  padding: "8px 16px",
                  borderRadius: 20,
                  cursor: "pointer",
                  fontFamily: "'Inter', sans-serif",
                  fontWeight: 700,
                  fontSize: 12.5,
                  color: following || requested ? t.text : "#fff",
                  background: following || requested ? t.surface : `linear-gradient(135deg, ${t.accent}, #FF3D6A)`,
                  border: following || requested ? `1px solid ${t.surfaceBorder}` : "none",
                }}
              >
                {following ? "Following" : requested ? "Requested" : "Follow"}
              </button>
            </div>
          </div>

          <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 5 }}>
            <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 17, color: t.text }}>{user.name}</span>
            <VerifiedDot kind={user.verified} />
          </div>
          <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 12.5, color: t.textDim, marginTop: 1 }}>@{user.username}</div>
          {user.bio && <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.text, marginTop: 8, lineHeight: 1.5 }}>{user.bio}</div>}
          {user.isPrivate && !following && <div style={{ marginTop: 10, color: t.textDim, font: "12px/1.5 Inter, sans-serif" }}>This account is private. Its posts are visible after the owner approves your follow request.</div>}

          <div style={{ display: "flex", gap: 22, marginTop: 14 }}>
            {[
              { label: "Posts", value: userPosts.length || "—" },
              { label: "Followers", value: user.followers },
              { label: "Following", value: user.following },
            ].map((s) => (
              <button key={s.label} onClick={async () => {
                if (s.label === "Posts") return;
                try {
                  const users = await onLoadConnections(user.id, s.label.toLowerCase());
                  setConnectionsSheet({ title: s.label, users });
                } catch (error) {
                  showToast(error.message);
                }
              }} style={{ background: "none", border: "none", cursor: s.label === "Posts" ? "default" : "pointer", padding: 0, textAlign: "left" }}>
                <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 15, color: t.text }}>{s.value}</div>
                <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: t.textDim }}>{s.label}</div>
              </button>
            ))}
          </div>

          <div style={{ display: "flex", marginTop: 18, borderBottom: `1px solid ${t.divider}` }}>
            {tabs.map((tb) => {
              const Icon = tb.icon;
              const isActive = tab === tb.key;
              return (
                <button
                  key={tb.key}
                  onClick={() => setTab(tb.key)}
                  style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "10px 0", background: "none", border: "none", borderBottom: isActive ? `2px solid ${t.accent}` : "2px solid transparent", cursor: "pointer" }}
                >
                  <Icon size={14} color={isActive ? t.accent : t.textDim} />
                  <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600, color: isActive ? t.accent : t.textDim }}>{tb.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {tab === "posts" &&
          (userPosts.length > 0 ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 2, padding: "2px 0 20px" }}>
              {userPosts.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSelectedPost(p)}
                  style={{
                    position: "relative",
                    aspectRatio: "1/1",
                    background: p.grad ? `linear-gradient(155deg, ${p.grad[0]}, ${p.grad[1]} 55%, ${p.grad[2]})` : `linear-gradient(155deg, ${user.grad[0]}, ${user.grad[1]})`,
                    border: "none",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  {p.type === "video" && <Play size={14} color="rgba(255,255,255,0.85)" fill="rgba(255,255,255,0.85)" style={{ position: "absolute", top: 6, right: 6 }} />}
                  {p.type === "carousel" && <div style={{ position: "absolute", top: 6, right: 6, width: 6, height: 6, borderRadius: 2, border: "1.5px solid rgba(255,255,255,0.85)" }} />}
                </button>
              ))}
            </div>
          ) : (
            <StubScreen icon={ImageIcon} title="No posts yet" body={`${user.username} hasn't posted anything yet.`} t={t} />
          ))}
        {tab === "reels" && <StubScreen icon={Film} title="No reels yet" body="Short videos from this account will show up here." t={t} />}
        {tab === "tagged" && <StubScreen icon={AtSign} title="No tagged posts yet" body="Posts this account is tagged in will appear here." t={t} />}
      </div>

      {toast && (
        <div style={{ position: "absolute", bottom: 14, left: "50%", transform: "translateX(-50%)", background: t.surfaceStrong, border: `1px solid ${t.surfaceBorder}`, backdropFilter: "blur(14px)", padding: "9px 16px", borderRadius: 20, fontFamily: "'Inter', sans-serif", fontSize: 12, color: t.text, whiteSpace: "nowrap", boxShadow: t.shadow, zIndex: 40 }}>
          {toast}
        </div>
      )}
      {connectionsSheet && <ConnectionsSheet title={connectionsSheet.title} users={connectionsSheet.users} onClose={() => setConnectionsSheet(null)} onOpenProfile={onOpenProfile} t={t} />}
      {selectedPost && (
        <div role="dialog" aria-modal="true" aria-label="Post details" style={{ position: "absolute", inset: 0, zIndex: 80, display: "flex", flexDirection: "column", justifyContent: "center", padding: 18, background: "rgba(0,0,0,0.78)" }} onClick={() => setSelectedPost(null)}>
          <div onClick={(event) => event.stopPropagation()} style={{ width: "100%", maxHeight: "90%", overflowY: "auto", borderRadius: 18, background: t.bg, border: `1px solid ${t.surfaceBorder}`, boxShadow: t.shadow }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px" }}>
              <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, color: t.text }}>@{user.username}'s post</span>
              <button aria-label="Close post" onClick={() => setSelectedPost(null)} style={{ display: "flex", border: 0, background: "none", cursor: "pointer", padding: 4 }}><X size={18} color={t.textDim} /></button>
            </div>
            {selectedPost.media?.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {selectedPost.media.map((media, index) => media.isVideo
                  ? <video key={`${selectedPost.id}-${index}`} src={media.dataUrl} controls playsInline style={{ display: "block", width: "100%", maxHeight: "55vh", background: "#000", objectFit: "contain" }} />
                  : <img key={`${selectedPost.id}-${index}`} src={media.dataUrl} alt={`Post media ${index + 1}`} style={{ display: "block", width: "100%", maxHeight: "55vh", objectFit: "contain", background: "#111" }} />)}
              </div>
            ) : (
              <div style={{ minHeight: 150, display: "grid", placeItems: "center", padding: 24, background: `linear-gradient(145deg, ${t.accent}22, ${t.surface})`, color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 15, textAlign: "center", whiteSpace: "pre-wrap" }}>{selectedPost.caption || "Text post"}</div>
            )}
            {selectedPost.media?.length > 0 && selectedPost.caption && (
              <div style={{ padding: 14, color: t.text, fontFamily: "'Inter', sans-serif", fontSize: 14, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{selectedPost.caption}</div>
            )}
            {selectedPost.location && <div style={{ padding: "0 14px 14px", color: t.textDim, fontFamily: "'Inter', sans-serif", fontSize: 12 }}>{selectedPost.location}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------
   LIVE STREAMING
--------------------------------------------------------- */
const LIVE_COMMENTS_POOL = ["🔥🔥🔥", "wait this is amazing", "hi from the group chat!", "say hi to Sam pls", "😍😍😍", "new here, loving this", "that was wild", "+1", "haha yes", "the vibes are immaculate", "🙌"];

function parseViewers(v) {
  if (!v) return 0;
  if (v.toUpperCase().includes("K")) return Math.round(parseFloat(v) * 1000);
  return parseInt(v, 10) || 0;
}
function formatViewers(n) {
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}

function LiveComments({ comments, t }) {
  const scrollRef = useRef(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [comments]);
  return (
    <div ref={scrollRef} style={{ maxHeight: 170, overflowY: "auto", padding: "0 14px 6px", display: "flex", flexDirection: "column", gap: 6 }}>
      {comments.map((c) => (
        <div key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "rgba(0,0,0,0.4)", padding: "5px 10px", borderRadius: 14, alignSelf: "flex-start", maxWidth: "85%" }}>
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600, color: c.me ? "#FFC93D" : "#3FC7BE" }}>{c.name}</span>
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 12, color: "#fff" }}>{c.text}</span>
        </div>
      ))}
    </div>
  );
}

function LiveKitViewerScreen({ story, onClose, t }) {
  const [room, setRoom] = useState(null);
  const [comments, setComments] = useState([]);
  const [gifts, setGifts] = useState([]);
  const [giftCatalog, setGiftCatalog] = useState([]);
  const [viewers, setViewers] = useState(story.viewers || 0);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [wallet, setWallet] = useState(null);
  const [following, setFollowing] = useState(false);
  const [followRequested, setFollowRequested] = useState(false);
  const videoRef = useRef(null);
  const lastEventAt = useRef(0);
  const seenEvents = useRef(new Set());

  useEffect(() => {
    let cancelled = false;
    let activeRoom = null;
    let pollTimer;
    let heartbeatTimer;
    const connect = async () => {
      try {
        const ticket = await apiRequest(`/api/creator/live/${story.id}/join`, { method: "POST" });
        const liveRoom = new Room({ adaptiveStream: true, dynacast: true });
        activeRoom = liveRoom;
        liveRoom.on(RoomEvent.Disconnected, () => {
          if (!cancelled) setError("The LIVE connection was interrupted. Reconnect by leaving and joining again.");
        });
        await liveRoom.connect(ticket.serverUrl, ticket.token);
        if (cancelled) {
          liveRoom.disconnect();
          return;
        }
        setRoom(liveRoom);
        const creatorWallet = await apiRequest("/api/creator/wallet");
        const creatorProfile = await apiRequest(`/api/users/${encodeURIComponent(story.creator.username)}`);
        if (!cancelled) {
          setWallet(creatorWallet);
          setGiftCatalog(creatorWallet.gifts || []);
          setFollowing(Boolean(creatorProfile.user.isFollowing));
        }
        const poll = async () => {
          const data = await apiRequest(`/api/creator/live/${story.id}/comments?after=${Math.max(0, lastEventAt.current - 1)}`);
          if (cancelled) return;
          const events = [...data.comments, ...(data.gifts || [])]
            .sort((first, second) => first.createdAt - second.createdAt);
          for (const item of events) {
            if (seenEvents.current.has(item.id)) continue;
            seenEvents.current.add(item.id);
            lastEventAt.current = Math.max(lastEventAt.current, item.createdAt);
            if (item.text !== undefined) {
              setComments((current) => [...current.slice(-49), {
                id: item.id,
                name: item.user.username,
                text: item.text,
              }]);
            } else {
              setGifts((current) => [...current.slice(-4), {
                id: item.id,
                name: item.name,
                emoji: item.emoji,
                sender: item.sender.username,
              }]);
            }
          }
          setViewers(data.viewers);
        };
        await poll();
        pollTimer = setInterval(() => poll().catch((pollError) => {
          if (!cancelled) setError(pollError.message);
        }), 3000);
        heartbeatTimer = setInterval(() => {
          apiRequest(`/api/creator/live/${story.id}/heartbeat`, { method: "POST" })
            .catch((heartbeatError) => { if (!cancelled) setError(heartbeatError.message); });
        }, 25_000);
      } catch (connectError) {
        if (!cancelled) setError(connectError.message);
      }
    };
    connect();
    return () => {
      cancelled = true;
      clearInterval(pollTimer);
      clearInterval(heartbeatTimer);
      activeRoom?.disconnect();
      apiRequest(`/api/creator/live/${story.id}/leave`, { method: "POST" }).catch(() => {});
    };
  }, [story.id]);

  useEffect(() => {
    if (!room || !videoRef.current) return undefined;
    const attached = new Set();
    const attach = (track) => {
      if (track?.kind === Track.Kind.Video && !attached.has(track)) {
        track.attach(videoRef.current);
        attached.add(track);
      }
    };
    const detach = (track) => {
      if (attached.has(track)) {
        track.detach(videoRef.current);
        attached.delete(track);
      }
    };
    const onSubscribed = (track) => attach(track);
    const onUnsubscribed = (track) => detach(track);
    room.on(RoomEvent.TrackSubscribed, onSubscribed);
    room.on(RoomEvent.TrackUnsubscribed, onUnsubscribed);
    room.remoteParticipants.forEach((participant) => {
      participant.videoTrackPublications.forEach((publication) => attach(publication.track));
    });
    return () => {
      room.off(RoomEvent.TrackSubscribed, onSubscribed);
      room.off(RoomEvent.TrackUnsubscribed, onUnsubscribed);
      attached.forEach((track) => detach(track));
    };
  }, [room]);

  const sendComment = async () => {
    if (!input.trim() || sending) return;
    setSending(true);
    try {
      await apiRequest(`/api/creator/live/${story.id}/comments`, {
        method: "POST",
        body: JSON.stringify({ text: input.trim() }),
      });
      setInput("");
    } catch (sendError) {
      setError(sendError.message);
    } finally {
      setSending(false);
    }
  };

  const sendGift = async (gift) => {
    try {
      const result = await apiRequest(`/api/creator/live/${story.id}/gifts`, {
        method: "POST",
        body: JSON.stringify({ giftId: gift.id, idempotencyKey: crypto.randomUUID() }),
      });
      if (!result.duplicate) {
        setWallet((current) => current ? { ...current, virtualGiftCoins: current.virtualGiftCoins - gift.coinValue } : current);
      }
    } catch (giftError) {
      setError(giftError.message);
    }
  };

  const sendLike = async () => {
    try {
      await apiRequest(`/api/creator/live/${story.id}/like`, { method: "POST" });
    } catch (likeError) {
      setError(likeError.message);
    }
  };

  const toggleFollow = async () => {
    try {
      const result = await apiRequest(`/api/users/${story.creator.id}/follow`, {
        method: following || followRequested ? "DELETE" : "POST",
      });
      setFollowing(result.following);
      setFollowRequested(result.requested);
    } catch (followError) {
      setError(followError.message);
    }
  };

  const shareLive = async () => {
    try {
      if (!navigator.share) throw new Error("Live sharing is not supported by this browser.");
      await navigator.share({
        title: story.title,
        text: `Watch @${story.creator.username} on Converse`,
        url: window.location.origin,
      });
      await apiRequest(`/api/creator/live/${story.id}/share`, { method: "POST" });
    } catch (shareError) {
      if (shareError.name !== "AbortError") setError(shareError.message);
    }
  };

  const reportOrBlock = async (action) => {
    try {
      if (action === "block") {
        await apiRequest(`/api/users/${story.creator.id}/block`, { method: "POST" });
        onClose();
      } else {
        await apiRequest(`/api/creator/live/${story.id}/report`, {
          method: "POST",
          body: JSON.stringify({ reason: "Inappropriate LIVE broadcast" }),
        });
        setError("Report submitted for moderation review.");
      }
    } catch (moderationError) {
      setError(moderationError.message);
    }
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 70, background: "#08090c", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <video ref={videoRef} autoPlay playsInline controls={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", background: "#08090c" }} />
      <div style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", gap: 10, padding: "16px 14px 10px", background: "linear-gradient(#0009,transparent)" }}>
        <Avatar initials={story.creator.username.slice(0, 2).toUpperCase()} grad={["#FF6A3D", "#3D7EFF"]} size={36} ring={["#FF3D3D", "#FF3D3D"]} t={t} />
        <div style={{ flex: 1, minWidth: 0, color: "#fff", fontFamily: "'Inter', sans-serif" }}>
          <div style={{ fontWeight: 700, fontSize: 13.5 }}>@{story.creator.username} · LIVE</div>
          <div style={{ fontSize: 11, opacity: 0.8 }}>{story.title} · {formatViewers(viewers)} watching</div>
        </div>
        <button onClick={toggleFollow} style={{ border: "1px solid #ffffff66", borderRadius: 14, padding: "5px 8px", background: "transparent", color: "#fff", font: "600 10px Inter, sans-serif" }}>{following ? "Following" : followRequested ? "Requested" : "Follow"}</button>
        <button onClick={shareLive} aria-label="Share LIVE" style={{ background: "none", border: 0, padding: 6, cursor: "pointer" }}><Share2 size={16} color="#fff" /></button>
        <button onClick={() => reportOrBlock("report")} aria-label="Report LIVE" style={{ background: "none", border: 0, padding: 6, cursor: "pointer" }}><Flag size={16} color="#fff" /></button>
        <button onClick={() => reportOrBlock("block")} aria-label="Block creator" style={{ background: "none", border: 0, padding: 6, cursor: "pointer" }}><Ban size={16} color="#fff" /></button>
        <button onClick={onClose} aria-label="Leave LIVE" style={{ background: "rgba(255,255,255,0.15)", border: 0, borderRadius: "50%", width: 32, height: 32, display: "grid", placeItems: "center", cursor: "pointer" }}><X size={16} color="#fff" /></button>
      </div>
      <div style={{ flex: 1 }} />
      <div style={{ position: "relative", zIndex: 1, padding: 12 }}>
        {error && <div role="alert" style={{ marginBottom: 8, padding: 9, borderRadius: 9, background: "#000b", color: "#fff", font: "11px Inter, sans-serif" }}>{error}</div>}
        {gifts.map((gift) => <div key={gift.id} role="status" style={{ color: "#fff", font: "13px Inter, sans-serif", textShadow: "0 1px 4px #000" }}>{gift.emoji} {gift.sender} sent {gift.name}</div>)}
        <LiveComments comments={comments} t={t} />
        <div style={{ display: "flex", gap: 7, marginTop: 8, alignItems: "center" }}>
          <input value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => event.key === "Enter" && sendComment()} placeholder="Say something…" maxLength={300} style={{ flex: 1, minWidth: 0, border: "1px solid #ffffff44", background: "#ffffff1c", borderRadius: 20, padding: "9px 13px", color: "#fff", outline: "none", font: "13px Inter, sans-serif" }} />
          <button onClick={sendComment} disabled={sending} aria-label="Send comment" style={{ border: 0, background: "transparent", padding: 4 }}><Send size={18} color="#fff" /></button>
          <button onClick={sendLike} aria-label="Like LIVE" style={{ border: 0, background: "transparent", padding: 4 }}><Heart size={19} color="#FF3D5A" fill="#FF3D5A" /></button>
        </div>
        {giftCatalog.length > 0 && (
          <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingTop: 8 }}>
            {giftCatalog.map((gift) => (
              <button key={gift.id} disabled={(wallet?.virtualGiftCoins || 0) < gift.coinValue} onClick={() => sendGift(gift)} style={{ flexShrink: 0, border: "1px solid #ffffff33", borderRadius: 18, background: "#0008", color: "#fff", padding: "5px 9px", font: "11px Inter, sans-serif" }}>
                {gift.emoji} {gift.coinValue} coins
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function LiveKitBroadcasterScreen({ onClose, t }) {
  const [title, setTitle] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [room, setRoom] = useState(null);
  const [broadcast, setBroadcast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const videoRef = useRef(null);
  const roomRef = useRef(null);
  const broadcastRef = useRef(null);
  const endingRef = useRef(false);

  useEffect(() => {
    if (!room || !videoRef.current) return undefined;
    const attached = new Set();
    const attach = (track) => {
      if (track?.kind === Track.Kind.Video && !attached.has(track)) {
        track.attach(videoRef.current);
        attached.add(track);
      }
    };
    const onPublished = (publication) => attach(publication.track);
    room.on(RoomEvent.LocalTrackPublished, onPublished);
    room.localParticipant.videoTrackPublications.forEach((publication) => attach(publication.track));
    return () => {
      room.off(RoomEvent.LocalTrackPublished, onPublished);
      attached.forEach((track) => track.detach(videoRef.current));
    };
  }, [room]);

  useEffect(() => {
    if (!broadcast) return undefined;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - broadcast.startedAt) / 1000)), 1000);
    const heartbeat = setInterval(() => {
      apiRequest(`/api/creator/live/${broadcast.id}/heartbeat`, { method: "POST" })
        .catch((heartbeatError) => setError(heartbeatError.message));
    }, 25_000);
    return () => { clearInterval(timer); clearInterval(heartbeat); };
  }, [broadcast]);

  useEffect(() => () => {
    endingRef.current = true;
    roomRef.current?.disconnect();
    if (broadcastRef.current) apiRequest(`/api/creator/live/${broadcastRef.current.id}/end`, { method: "POST" }).catch(() => {});
  }, []);

  const start = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    setError("");
    let createdBroadcast = null;
    let liveRoom = null;
    try {
      const response = await apiRequest("/api/creator/live", {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), coverUrl: coverUrl.trim() || null }),
      });
      createdBroadcast = response.broadcast;
      broadcastRef.current = createdBroadcast;
      liveRoom = new Room({ adaptiveStream: true, dynacast: true });
      roomRef.current = liveRoom;
      liveRoom.on(RoomEvent.Disconnected, () => {
        const activeBroadcast = broadcastRef.current;
        if (!endingRef.current && activeBroadcast) {
          apiRequest(`/api/creator/live/${activeBroadcast.id}/end`, { method: "POST" })
            .catch((endError) => setError(endError.message))
            .finally(() => {
              broadcastRef.current = null;
              setBroadcast(null);
              setError("The LIVE stream disconnected and was ended. Start a new broadcast to try again.");
            });
        }
      });
      await liveRoom.connect(response.serverUrl, response.token);
      await liveRoom.localParticipant.setCameraEnabled(true);
      await liveRoom.localParticipant.setMicrophoneEnabled(true);
      setRoom(liveRoom);
      setBroadcast(createdBroadcast);
    } catch (startError) {
      endingRef.current = true;
      liveRoom?.disconnect();
      if (createdBroadcast) {
        await apiRequest(`/api/creator/live/${createdBroadcast.id}/end`, { method: "POST" }).catch(() => {});
        broadcastRef.current = null;
      }
      endingRef.current = false;
      setError(startError.message || "Camera or microphone permission was denied.");
    } finally {
      setBusy(false);
    }
  };

  const end = async () => {
    setBusy(true);
    endingRef.current = true;
    try {
      if (broadcast) await apiRequest(`/api/creator/live/${broadcast.id}/end`, { method: "POST" });
      roomRef.current?.disconnect();
      roomRef.current = null;
      broadcastRef.current = null;
      endingRef.current = false;
      onClose();
    } catch (endError) {
      setError(endError.message);
    } finally {
      endingRef.current = false;
      setBusy(false);
    }
  };

  const time = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 70, background: "#08090c", color: "#fff", display: "flex", flexDirection: "column" }}>
      {broadcast && <video ref={videoRef} autoPlay muted playsInline style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
      <div style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", padding: 14, gap: 8, background: "#0007" }}>
        <Radio size={18} color="#FF3D3D" />
        <span style={{ flex: 1, font: "700 15px 'Space Grotesk', sans-serif" }}>{broadcast ? `LIVE · ${time}` : "Start a real LIVE broadcast"}</span>
        <button onClick={broadcast ? end : onClose} aria-label={broadcast ? "End LIVE" : "Close"} style={{ background: "transparent", border: 0, padding: 6, cursor: "pointer" }}><X size={18} color="#fff" /></button>
      </div>
      {!broadcast ? (
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 12, padding: 20 }}>
          <p style={{ font: "13px/1.5 Inter, sans-serif", color: "#d0d0d0" }}>Your camera and microphone are requested only after you start. LIVE requires an eligible account and a configured LiveKit server.</p>
          <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="LIVE title" style={{ border: "1px solid #ffffff33", borderRadius: 10, padding: 12, background: "#ffffff13", color: "#fff", font: "13px Inter, sans-serif" }} />
          <input value={coverUrl} onChange={(event) => setCoverUrl(event.target.value)} placeholder="Optional HTTPS cover image URL" style={{ border: "1px solid #ffffff33", borderRadius: 10, padding: 12, background: "#ffffff13", color: "#fff", font: "13px Inter, sans-serif" }} />
          {error && <div role="alert" style={{ color: "#ffaaaa", font: "12px Inter, sans-serif" }}>{error}</div>}
          <button disabled={busy || !title.trim()} onClick={start} style={{ border: 0, borderRadius: 12, padding: 13, background: "#e43f4f", color: "#fff", font: "700 13px Inter, sans-serif", opacity: busy || !title.trim() ? 0.6 : 1 }}>{busy ? "Connecting…" : "Start LIVE"}</button>
        </div>
      ) : (
        <div style={{ position: "relative", zIndex: 1, marginTop: "auto", padding: 14, background: "linear-gradient(transparent,#000b)" }}>
          <div>{broadcast.title}</div>
          {error && <div role="alert" style={{ marginTop: 8, color: "#ffaaaa", font: "12px Inter, sans-serif" }}>{error}</div>}
          <button disabled={busy} onClick={end} style={{ marginTop: 12, border: 0, borderRadius: 10, padding: 11, background: "#e43f4f", color: "#fff", font: "700 12px Inter, sans-serif" }}>End LIVE</button>
        </div>
      )}
    </div>
  );
}

function LegacyLiveViewerScreen({ story, onClose, t }) {
  const [viewers, setViewers] = useState(parseViewers(story.viewers));
  const [comments, setComments] = useState([
    { id: 1, name: "jade_m", text: "just joined!" },
    { id: 2, name: "kofi", text: "🔥🔥🔥" },
  ]);
  const [hearts, setHearts] = useState([]);
  const [input, setInput] = useState("");

  useEffect(() => {
    const iv = setInterval(() => {
      const name = SEARCH_PEOPLE[Math.floor(Math.random() * SEARCH_PEOPLE.length)].username;
      const text = LIVE_COMMENTS_POOL[Math.floor(Math.random() * LIVE_COMMENTS_POOL.length)];
      setComments((prev) => [...prev.slice(-30), { id: Date.now(), name, text }]);
      setViewers((v) => v + Math.floor(Math.random() * 6) - 1);
    }, 2600);
    return () => clearInterval(iv);
  }, []);

  const sendComment = () => {
    if (!input.trim()) return;
    setComments((prev) => [...prev, { id: Date.now(), name: "you.on.converse", text: input.trim(), me: true }]);
    setInput("");
  };

  const sendHeart = () => {
    const id = Date.now() + Math.random();
    setHearts((prev) => [...prev, { id, x: 18 + Math.random() * 55 }]);
    setTimeout(() => setHearts((prev) => prev.filter((h) => h.id !== id)), 1800);
  };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 70, background: `linear-gradient(165deg, ${story.grad[0]}, #0A0A0C 65%)`, display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 14px 10px" }}>
        <Avatar initials={story.initials} grad={story.grad} size={36} ring={["#FF3D3D", "#FF3D3D"]} t={t} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 13.5, color: "#fff" }}>{story.name}</span>
            <span style={{ background: "#FF3D3D", color: "#fff", fontSize: 9, fontWeight: 700, padding: "2px 6px", borderRadius: 5, letterSpacing: 0.4, fontFamily: "'Inter', sans-serif" }}>LIVE</span>
          </div>
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: "rgba(255,255,255,0.75)" }}>{formatViewers(viewers)} watching</span>
        </div>
        <button onClick={onClose} style={{ width: 32, height: 32, borderRadius: "50%", background: "rgba(255,255,255,0.15)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
          <X size={16} color="#fff" />
        </button>
      </div>

      <div style={{ flex: 1, position: "relative" }}>
        <div style={{ position: "absolute", right: 10, bottom: 0, width: 44, height: 220, pointerEvents: "none" }}>
          {hearts.map((h) => (
            <Heart key={h.id} size={22} color="#FF3D5A" fill="#FF3D5A" style={{ position: "absolute", left: h.x, bottom: 0, animation: "floatUp 1.8s ease-out forwards" }} />
          ))}
        </div>
      </div>

      <LiveComments comments={comments} t={t} />

      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px calc(12px + env(safe-area-inset-bottom))" }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendComment()}
          placeholder="Say something…"
          style={{ flex: 1, border: "1px solid rgba(255,255,255,0.25)", background: "rgba(255,255,255,0.12)", borderRadius: 20, padding: "9px 14px", fontFamily: "'Inter', sans-serif", fontSize: 13, color: "#fff", outline: "none", minWidth: 0 }}
        />
        <button onClick={sendHeart} style={{ width: 36, height: 36, borderRadius: "50%", background: "rgba(255,255,255,0.15)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
          <Heart size={17} color="#FF3D5A" fill="#FF3D5A" />
        </button>
        <button style={{ width: 36, height: 36, borderRadius: "50%", background: "rgba(255,255,255,0.15)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
          <Gift size={16} color="#FFC93D" />
        </button>
      </div>
    </div>
  );
}

function LegacyGoLiveScreen({ onClose, t }) {
  const [step, setStep] = useState("setup");
  const [title, setTitle] = useState("");
  const [viewers, setViewers] = useState(3);
  const [seconds, setSeconds] = useState(0);
  const [comments, setComments] = useState([]);

  useEffect(() => {
    if (step !== "live") return;
    const t1 = setInterval(() => setSeconds((s) => s + 1), 1000);
    const t2 = setInterval(() => setViewers((v) => v + Math.floor(Math.random() * 4)), 2200);
    const t3 = setInterval(() => {
      const name = SEARCH_PEOPLE[Math.floor(Math.random() * SEARCH_PEOPLE.length)].username;
      const text = LIVE_COMMENTS_POOL[Math.floor(Math.random() * LIVE_COMMENTS_POOL.length)];
      setComments((prev) => [...prev.slice(-30), { id: Date.now(), name, text }]);
    }, 2600);
    return () => { clearInterval(t1); clearInterval(t2); clearInterval(t3); };
  }, [step]);

  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");

  if (step === "setup") {
    return (
      <div style={{ position: "absolute", inset: 0, zIndex: 70, background: t.bg, backgroundImage: t.bgGradient, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 14px 12px", borderBottom: `1px solid ${t.divider}` }}>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 4 }}><ChevronLeft size={22} color={t.text} /></button>
          <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 18, color: t.text }}>Go Live</span>
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "20px 26px", gap: 16, textAlign: "center" }}>
          <div style={{ width: 64, height: 64, borderRadius: 20, background: "rgba(255,61,61,0.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Radio size={26} color="#FF3D3D" />
          </div>
          <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.textDim, lineHeight: 1.6 }}>Give your live stream a title. Followers get notified the moment you go live.</div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What's happening?"
            style={{ width: "100%", border: `1px solid ${t.surfaceBorder}`, background: t.surface, borderRadius: 12, padding: "11px 14px", fontFamily: "'Inter', sans-serif", fontSize: 13.5, color: t.text, outline: "none" }}
          />
        </div>
        <div style={{ padding: "12px 20px calc(20px + env(safe-area-inset-bottom))" }}>
          <button
            onClick={() => setStep("live")}
            style={{ width: "100%", padding: "13px 0", borderRadius: 14, border: "none", cursor: "pointer", background: "#FF3D3D", color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}
          >
            <Radio size={16} /> Start Live
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 70, background: "linear-gradient(165deg, #FF6A3D, #0A0A0C 65%)", display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 14px 10px" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ background: "#FF3D3D", color: "#fff", fontSize: 9, fontWeight: 700, padding: "2px 6px", borderRadius: 5, fontFamily: "'Inter', sans-serif" }}>LIVE</span>
            <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: "#fff" }}>{mm}:{ss}</span>
          </div>
          <span style={{ fontFamily: "'Inter', sans-serif", fontSize: 11, color: "rgba(255,255,255,0.75)" }}>{formatViewers(viewers)} watching{title ? ` · ${title}` : ""}</span>
        </div>
        <button onClick={onClose} style={{ padding: "7px 14px", borderRadius: 20, background: "rgba(255,255,255,0.18)", border: "none", color: "#fff", fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: 12, cursor: "pointer" }}>
          End Live
        </button>
      </div>
      <div style={{ flex: 1 }} />
      <LiveComments comments={comments} t={t} />
      <div style={{ height: 14 }} />
    </div>
  );
}

/* ---------------------------------------------------------
   PLACEHOLDER / EMPTY-STATE SCREENS (next build phases)
--------------------------------------------------------- */
function StubScreen({ icon: Icon, title, body, t }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "70px 34px", textAlign: "center", gap: 14 }}>
      <div
        style={{
          width: 58,
          height: 58,
          borderRadius: 18,
          background: t.surface,
          border: `1px solid ${t.surfaceBorder}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon size={24} color={t.accent} />
      </div>
      <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 600, fontSize: 16, color: t.text }}>{title}</div>
      <div style={{ fontFamily: "'Inter', sans-serif", fontSize: 13, color: t.textDim, lineHeight: 1.6 }}>{body}</div>
    </div>
  );
}

/* ---------------------------------------------------------
   BOTTOM NAV
--------------------------------------------------------- */
function BottomNav({ active, setActive, unreadCount, onCreate, t }) {
  return (
    <div
      style={{
        position: "absolute",
        bottom: 0,
        left: 0,
        right: 0,
        padding: "8px 8px calc(8px + env(safe-area-inset-bottom))",
        background: t.surfaceStrong,
        backdropFilter: "blur(20px) saturate(160%)",
        WebkitBackdropFilter: "blur(20px) saturate(160%)",
        borderTop: `1px solid ${t.divider}`,
        display: "flex",
        zIndex: 30,
      }}
    >
      {NAV_ITEMS.map((item) => {
        const isActive = item.key === active;
        const isAI = item.key === "ai";
        const Icon = item.icon;
        return (
          <React.Fragment key={item.key}>
          <button
            onClick={() => setActive(item.key)}
            style={{
              flex: 1,
              background: "none",
              border: "none",
              cursor: "pointer",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 3,
              padding: "7px 0 5px",
              position: "relative",
            }}
          >
            <div
              style={{
                width: 40,
                height: 26,
                borderRadius: 14,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: isActive ? `${t.accent}1f` : "transparent",
                transition: "background 0.3s ease",
                position: "relative",
              }}
            >
              {isAI ? (
                <div style={{ width: 18, height: 18, borderRadius: 6, overflow: "hidden", opacity: isActive ? 1 : 0.6, filter: isActive ? "none" : "grayscale(0.4)" }}>
                  <img src={MARTIN_AI_MARK} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                </div>
              ) : (
                <Icon size={19} color={isActive ? t.accent : t.textDim} strokeWidth={isActive ? 2.4 : 2} />
              )}
              {item.key === "notifs" && unreadCount > 0 && (
                <span style={{ position: "absolute", top: 2, right: 8, width: 8, height: 8, borderRadius: "50%", background: "#FF3D5A", border: `1.5px solid ${t.bg}` }} />
              )}
            </div>
            <span style={{ fontSize: 9.5, fontFamily: "'Inter', sans-serif", fontWeight: isActive ? 600 : 500, color: isActive ? t.accent : t.textDim }}>
              {item.label}
            </span>
          </button>
          {item.key === "ai" && (
            <button
              onClick={onCreate}
              aria-label="Create a Reel, photo or write-up"
              title="Create a Reel, photo or write-up"
              style={{ flex: 1, background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 3, padding: "7px 0 5px" }}
            >
              <div style={{ width: 40, height: 26, borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", background: `linear-gradient(135deg, ${t.accent}, #ff3d6a)` }}>
                <Plus size={20} color="#fff" strokeWidth={2.8} />
              </div>
              <span style={{ fontSize: 9.5, fontFamily: "'Inter', sans-serif", fontWeight: 600, color: t.textDim }}>Create</span>
            </button>
          )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------
   PHONE FRAME
--------------------------------------------------------- */
// Tracks the real viewport so the app can fill a real phone screen,
// and shrink the demo phone frame on short desktop windows.
function useViewport() {
  const read = () => ({
    w: typeof window === "undefined" ? 1024 : window.innerWidth,
    h: typeof window === "undefined" ? 900 : (window.visualViewport?.height || window.innerHeight),
  });
  const [vp, setVp] = useState(read);
  useEffect(() => {
    const onResize = () => setVp(read());
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, []);
  return vp;
}

// Phones and small windows get the app full-screen (no fake bezel / notch / status bar,
// which used to push the app off-screen). Larger screens keep the demo phone frame.
const COMPACT_MAX_WIDTH = 520;

function PhoneFrame({ children, t, reduceMotion, largerText, compact, viewportH }) {
  const motionCss = reduceMotion && (
    <style>{`
      .converse-phone * {
        animation-duration: 0.001s !important;
        animation-delay: 0s !important;
        transition-duration: 0.001s !important;
      }
    `}</style>
  );

  if (compact) {
    return (
      <div
        className="converse-phone"
        style={{
          width: "100%",
          height: "100%",
          position: "relative",
          overflow: "hidden",
          background: t.bg,
          backgroundImage: t.bgGradient,
          display: "flex",
          flexDirection: "column",
          zoom: largerText ? 1.12 : 1,
          paddingTop: "env(safe-area-inset-top, 0px)",
          boxSizing: "border-box",
        }}
      >
        {motionCss}
        {children}
      </div>
    );
  }

  const frameH = Math.max(560, Math.min(780, viewportH - 48));
  return (
    <div
      style={{
        width: 375,
        height: frameH,
        borderRadius: 52,
        padding: 12,
        background: "linear-gradient(155deg, #2a2a2e, #0c0c0e)",
        boxShadow: "0 40px 90px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.05) inset",
        position: "relative",
        flexShrink: 0,
      }}
    >
      {motionCss}
      <div
        className="converse-phone"
        style={{
          width: "100%",
          height: "100%",
          borderRadius: 40,
          overflow: "hidden",
          position: "relative",
          background: t.bg,
          backgroundImage: t.bgGradient,
          display: "flex",
          flexDirection: "column",
          zoom: largerText ? 1.12 : 1,
        }}
      >
        {/* status bar (demo frame only) */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "16px 26px 4px",
            fontFamily: "'Inter', sans-serif",
            fontSize: 13,
            fontWeight: 600,
            color: t.text,
            zIndex: 40,
          }}
        >
          <span>9:41</span>
          <div
            style={{
              position: "absolute",
              top: 6,
              left: "50%",
              transform: "translateX(-50%)",
              width: 120,
              height: 30,
              background: "#000",
              borderRadius: 20,
            }}
          />
          <span style={{ letterSpacing: 1 }}>●●●  ▲  ▮</span>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------
   MAIN APP
--------------------------------------------------------- */
export default function ConverseApp() {
  const [themeMode, setThemeMode] = useState(() => {
    const savedTheme = typeof window === "undefined"
      ? null
      : window.localStorage.getItem("converse-theme-mode");
    return ["light", "dark", "device"].includes(savedTheme) ? savedTheme : "dark";
  }); // 'light' | 'dark' | 'device'
  const [systemTheme, setSystemTheme] = useState(() =>
    typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  );

  useEffect(() => {
    window.localStorage.setItem("converse-theme-mode", themeMode);
  }, [themeMode]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e) => setSystemTheme(e.matches ? "dark" : "light");
    if (mql.addEventListener) mql.addEventListener("change", handler);
    else mql.addListener(handler);
    return () => {
      if (mql.removeEventListener) mql.removeEventListener("change", handler);
      else mql.removeListener(handler);
    };
  }, []);

  const theme = themeMode === "device" ? systemTheme : themeMode;
  const [phase, setPhase] = useState("splash");
  const [authSession, setAuthSession] = useState(null); // Session metadata; the credential stays in an HttpOnly cookie.
  const [active, setActive] = useState("home");
  const [chats, setChats] = useState([]);
  const [savedMedia, setSavedMedia] = useState([]);
  const [posts, setPosts] = useState([]);
  const [sponsoredPosts, setSponsoredPosts] = useState([]);
  const [profilePosts, setProfilePosts] = useState([]);
  const [backendError, setBackendError] = useState("");
  const [composerTarget, setComposerTarget] = useState(null); // null | "new" | postId
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [composerMusic, setComposerMusic] = useState(null);
  const [openChatId, setOpenChatId] = useState(null);
  const [aiMessages, setAiMessages] = useState([]);
  const [aiConversations, setAiConversations] = useState([]);
  const [activeAiConversationId, setActiveAiConversationId] = useState(null);
  const activeAiConversationIdRef = useRef(null);
  useEffect(() => {
    activeAiConversationIdRef.current = activeAiConversationId;
  }, [activeAiConversationId]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMood, setAiMood] = useState(MARTIN_INITIAL_MOOD); // { anger, warmth, abuse }
  const aiLastProvokedRef = useRef(0);
  const aiLastTickRef = useRef(Date.now());
  // Let the reply-style state gradually return to neutral after the conversation changes tone.
  useEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      const calmFor = now - aiLastProvokedRef.current;
      setAiMood((m) => {
        let { anger, warmth, abuse } = m;
        if (calmFor >= 90000 && anger > 0) anger -= 1;
        if (calmFor >= 180000 && abuse > 0) abuse -= 1;
        if (calmFor >= 300000 && warmth > 0) warmth -= 1;
        if (anger === m.anger && warmth === m.warmth && abuse === m.abuse) return m;
        aiLastProvokedRef.current = now - (calmFor >= 90000 ? 60000 : 0); // step down gradually
        return { anger, warmth, abuse };
      });
    }, 30000);
    return () => clearInterval(id);
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [viewingProfile, setViewingProfile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [largerText, setLargerText] = useState(false);
  const [language, setLanguage] = useState("English");
  const [appSettings, setAppSettings] = useState({
    notif_likes: true, notif_comments: true, notif_follows: true, notif_messages: true, notif_live: true,
    msg_read_receipts: true, msg_online_status: true, msg_requests: true,
    allow_tags: true, allow_mentions: true,
    comments_everyone: true, hide_offensive_comments: true,
    story_replies: true, story_sharing: true, story_save: false,
    reels_autoplay: true, reels_data_saver: false,
    content_sensitive: false, content_reduce_similar: true,
    private_account: false, show_activity_status: true, profile_view_notifications: false,
    ads_personalized: true, ads_partner_data: false,
    personalize_recommendations: true, personalize_search: true,
    location_services: false, location_tag_posts: true,
    creator_analytics: true, creator_monetization: false, creator_business_profile: false,
    chatTheme: "default", sentBubbleColor: "#3d7eff", receivedBubbleColor: "#30323c", bubbleShape: "soft",
  });
  const [networkDataSaver, setNetworkDataSaver] = useState(() => Boolean(navigator.connection?.saveData));
  useEffect(() => {
    const connection = navigator.connection;
    if (!connection) return undefined;
    const update = () => setNetworkDataSaver(Boolean(connection.saveData));
    connection.addEventListener?.("change", update);
    update();
    return () => connection.removeEventListener?.("change", update);
  }, []);
  const dataSaverEnabled = Boolean(appSettings.reels_data_saver || networkDataSaver);
  const autoplayEnabled = Boolean(appSettings.reels_autoplay && !dataSaverEnabled);
  const updateAppSettings = (patch) => {
    const updated = { ...appSettings, ...patch };
    setAppSettings(updated);
    if (patch.profile_view_notifications === false) {
      setNotifs((previous) => previous.filter((notification) => notification.type !== "profile_view"));
    }
    if (authSession?.user?.id) {
      apiRequest("/api/users/me/preferences", {
        method: "PUT",
        body: JSON.stringify({ preferences: updated }),
      }).catch((error) => setBackendError(error.message));
    }
  };
  const [twoFA, setTwoFA] = useState(false);
  const [notifs, setNotifs] = useState(NOTIFS_INITIAL);
  const markProfileViewsRead = async () => {
    try {
      await apiRequest("/api/users/me/profile-views/read", { method: "POST" });
      setNotifs((previous) => previous.map((notification) => notification.type === "profile_view"
        ? { ...notification, unread: false }
        : notification));
    } catch (error) {
      setBackendError(error.message);
    }
  };
  const [liveViewing, setLiveViewing] = useState(null);
  const [goingLive, setGoingLive] = useState(false);
  const [myStories, setMyStories] = useState([]); // array of { id, image } — supports multiple posts
  const [otherAccounts, setOtherAccounts] = useState([]); // saved accounts besides the active one
  const [paymentMethods, setPaymentMethods] = useState([{ id: 1, brand: "Visa", last4: "4242", expiry: "09/28" }]);
  const [isPremium, setIsPremium] = useState(false);
  const [connections, setConnections] = useState({}); // { [serviceKey]: boolean }
  const [storyViewer, setStoryViewer] = useState(null); // { stories: [...], startIndex } | null
  const [videoFeedViewer, setVideoFeedViewer] = useState(null); // { videos: [...], startIndex } | null
  const [profile, setProfile] = useState({
    name: "You",
    username: "you.on.converse",
    bio: "exploring, building, converse-ing 🌅",
    followers: 1245,
    following: 389,
    verified: null,
    avatarGrad: ["#FF6A3D", "#FF3D6A"],
    coverGrad: ["#FF6A3D", "#3D7EFF"],
    avatarImage: null,
    coverImage: null,
  });
  const vp = useViewport();
  const compact = vp.w <= COMPACT_MAX_WIDTH;
  const t = THEMES[theme];
  const replyTimers = useRef({});
  const sponsoredIds = new Set(sponsoredPosts.map((post) => post.id));
  const postsById = new Map(posts.map((post) => [post.id, post]));
  const feedPosts = [
    ...sponsoredPosts.map((post) => ({ ...(postsById.get(post.id) || {}), ...post, sponsored: true })),
    ...posts.filter((post) => !sponsoredIds.has(post.id)),
  ];

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me", { credentials: "include" })
      .then(async (response) => {
        if (response.status === 401) return null;
        if (!response.ok) throw new Error(`Session restore failed (${response.status}).`);
        return response.json();
      })
      .then((data) => {
        if (!data || cancelled) return;
        setAuthSession({ name: data.user.name, user: data.user });
        setProfile((current) => ({
          ...current,
          name: data.user.name,
          username: data.user.username,
          bio: data.user.bio,
          avatarImage: data.user.avatarUrl,
          coverImage: data.user.coverUrl,
          avatarGrad: data.user.avatarGrad || current.avatarGrad,
          coverGrad: data.user.coverGrad || current.coverGrad,
          followers: data.user.followers,
          following: data.user.following,
          id: data.user.id,
          verified: data.user.verified || null,
        }));
        setPhase("app");
      })
      .catch((error) => {
        if (!cancelled) console.error("Could not restore the Converse session:", error);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!authSession?.user?.id) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const [feed, currentUser, ownPosts, conversations, groups] = await Promise.all([
          apiRequest("/api/feed"),
          apiRequest("/api/users/me"),
          apiRequest("/api/users/me/posts"),
          apiRequest("/api/conversations"),
          apiRequest("/api/groups"),
        ]);
        const directChats = await Promise.all(conversations.conversations.map(async (conversation) => {
          const { messages } = await apiRequest(`/api/conversations/${conversation.id}/messages`);
          const participant = personFromApi(conversation.participant);
          return {
            id: conversation.id,
            participantId: participant.id,
            name: participant.username,
            initials: participant.initials,
            grad: participant.grad,
            verified: participant.verified,
            avatarImage: participant.avatarImage,
            online: false,
            typingNow: false,
            messages: messages.map((message) => messageFromApi(message, authSession.user.id)),
            muted: false,
            disappearing: false,
            restricted: false,
            blocked: conversation.blockedByMe,
          };
        }));
        const groupChats = await Promise.all(groups.groups.map(async (group) => {
          const { messages } = await apiRequest(`/api/groups/${group.id}/messages`);
          return {
            id: group.id,
            isGroup: true,
            name: group.name,
            description: group.description,
            memberCount: group.memberCount,
            role: group.role,
            creatorId: group.creatorId,
            initials: group.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase(),
            grad: ["#3FC7BE", "#3D7EFF"],
            online: false,
            typingNow: false,
            messages: messages.map((message) => ({
              ...messageFromApi(message, authSession.user.id),
              sender: message.sender,
              senderName: message.sender?.name,
            })),
            muted: false,
            disappearing: false,
            restricted: false,
            blocked: false,
          };
        }));
        if (cancelled) return;
        setPosts(feed.posts.map(postFromApi));
        setProfilePosts(ownPosts.posts.map(postFromApi));
        setChats([...directChats, ...groupChats]);
        const user = currentUser.user;
        setProfile((current) => ({
          ...current,
          name: user.name,
          username: user.username,
          bio: user.bio,
          avatarImage: user.avatarUrl,
          coverImage: user.coverUrl,
          avatarGrad: user.avatarGrad || current.avatarGrad,
          coverGrad: user.coverGrad || current.coverGrad,
          followers: user.followers,
          following: user.following,
          id: user.id,
        }));
        setBackendError("");
      } catch (error) {
        if (!cancelled) setBackendError(error.message);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [authSession?.user?.id]);

  useEffect(() => {
    if (!authSession?.user?.id) {
      setSavedMedia([]);
      return undefined;
    }
    let cancelled = false;
    apiRequest("/api/saved-media")
      .then(({ items }) => { if (!cancelled) setSavedMedia(items || []); })
      .catch((error) => { if (!cancelled) setBackendError(error.message); });
    return () => { cancelled = true; };
  }, [authSession?.user?.id]);

  useEffect(() => {
    if (!authSession?.user?.id) {
      setSponsoredPosts([]);
      return undefined;
    }
    let cancelled = false;
    const loadPromotedFeed = async () => {
      try {
        const { campaigns } = await apiRequest("/api/promotions/feed");
        if (!cancelled) setSponsoredPosts((campaigns || []).map(postFromApi));
      } catch (error) {
        if (!cancelled) setBackendError(error.message);
      }
    };
    loadPromotedFeed();
    window.addEventListener("focus", loadPromotedFeed);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", loadPromotedFeed);
    };
  }, [authSession?.user?.id]);

  useEffect(() => {
    if (!authSession?.user?.id) return undefined;
    let cancelled = false;
    Promise.all([
      apiRequest("/api/users/me/preferences"),
      apiRequest("/api/ai/conversations"),
    ]).then(async ([preferenceData, historyData]) => {
      let conversations = historyData.conversations;
      if (!conversations.length) {
        const { conversation } = await apiRequest("/api/ai/conversations", {
          method: "POST",
          body: JSON.stringify({ title: "New conversation" }),
        });
        conversations = [conversation];
      }
      const current = conversations[0];
      const { messages } = await apiRequest(`/api/ai/conversations/${current.id}/messages`);
      if (cancelled) return;
      setAppSettings((previous) => ({ ...previous, ...preferenceData.preferences }));
      setAiConversations(conversations);
      setActiveAiConversationId(current.id);
      activeAiConversationIdRef.current = current.id;
      setAiMessages(messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        attachments: message.attachments || [],
      })));
    }).catch((error) => {
      if (!cancelled) setBackendError(error.message);
    });
    return () => { cancelled = true; };
  }, [authSession?.user?.id]);

  useEffect(() => {
    if (!authSession?.user?.id || !appSettings.profile_view_notifications) return undefined;
    let cancelled = false;
    const loadProfileViews = async () => {
      try {
        const { views } = await apiRequest("/api/users/me/profile-views");
        if (cancelled) return;
        const profileNotifications = (views || []).map((view) => ({
          id: `profile-view-${view.id}`,
          type: "profile_view",
          name: view.username,
          initials: view.username.slice(0, 2).toUpperCase(),
          grad: view.avatarGradient,
          text: "viewed your profile",
          time: relativeTime(view.viewedAt),
          unread: !view.readAt,
          group: Date.now() - view.viewedAt < 86_400_000 ? "New" : "Earlier",
        }));
        setNotifs((previous) => [
          ...previous.filter((notification) => notification.type !== "profile_view"),
          ...profileNotifications,
        ]);
      } catch (error) {
        if (!cancelled) setBackendError(error.message);
      }
    };
    loadProfileViews();
    const timer = window.setInterval(loadProfileViews, 30_000);
    window.addEventListener("focus", loadProfileViews);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", loadProfileViews);
    };
  }, [authSession?.user?.id, appSettings.profile_view_notifications]);

  // Make sure the page scales to the device and can draw under the notch / home bar.
  useEffect(() => {
    let meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "viewport");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", "width=device-width, initial-scale=1, viewport-fit=cover");
  }, []);

  useEffect(() => () => Object.values(replyTimers.current).forEach(clearTimeout), []);

  const createAIConversation = async () => {
    const { conversation } = await apiRequest("/api/ai/conversations", {
      method: "POST",
      body: JSON.stringify({ title: "New conversation" }),
    });
    setAiConversations((previous) => [conversation, ...previous]);
    setActiveAiConversationId(conversation.id);
    activeAiConversationIdRef.current = conversation.id;
    setAiMessages([]);
    return conversation.id;
  };

  const selectAIConversation = async (conversationId) => {
    if (!conversationId || conversationId === activeAiConversationId) return;
    try {
      const { messages } = await apiRequest(`/api/ai/conversations/${conversationId}/messages`);
      setActiveAiConversationId(conversationId);
      activeAiConversationIdRef.current = conversationId;
      setAiMessages(messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        attachments: message.attachments || [],
      })));
    } catch (error) {
      setBackendError(error.message);
    }
  };

  const saveGeneratedMedia = async ({ conversationId, prompt, kind, mediaUrl }) => {
    const targetConversationId = conversationId || await createAIConversation();
    const content = `Generated ${kind}: ${prompt}`;
    const { message, title } = await apiRequest(`/api/ai/conversations/${targetConversationId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        role: "assistant",
        content,
        attachments: [{ generated: true, kind, prompt, mediaUrl }],
      }),
    });
    if (activeAiConversationIdRef.current === targetConversationId) {
      setAiMessages((previous) => [...previous, {
        id: message.id,
        role: "assistant",
        content: message.content,
        attachments: message.attachments || [],
      }]);
    }
    setAiConversations((previous) => previous.map((conversation) => conversation.id === targetConversationId
      ? { ...conversation, title, lastMessage: content, updatedAt: message.createdAt }
      : conversation));
  };

  const renameAIConversation = async () => {
    if (!activeAiConversationId) return;
    const current = aiConversations.find((conversation) => conversation.id === activeAiConversationId);
    const title = window.prompt("Rename this conversation", current?.title || "");
    if (title === null) return;
    try {
      const { conversation } = await apiRequest(`/api/ai/conversations/${activeAiConversationId}`, {
        method: "PATCH",
        body: JSON.stringify({ title }),
      });
      setAiConversations((previous) => previous.map((item) => item.id === conversation.id
        ? { ...item, title: conversation.title, updatedAt: conversation.updatedAt }
        : item));
    } catch (error) {
      setBackendError(error.message);
    }
  };

  const deleteAIConversation = async () => {
    if (!activeAiConversationId || !window.confirm("Delete this conversation and its messages?")) return;
    try {
      await apiRequest(`/api/ai/conversations/${activeAiConversationId}`, { method: "DELETE" });
      const remaining = aiConversations.filter((item) => item.id !== activeAiConversationId);
      setAiConversations(remaining);
      setActiveAiConversationId(null);
      activeAiConversationIdRef.current = null;
      setAiMessages([]);
      if (remaining.length) {
        const { messages } = await apiRequest(`/api/ai/conversations/${remaining[0].id}/messages`);
        setActiveAiConversationId(remaining[0].id);
        activeAiConversationIdRef.current = remaining[0].id;
        setAiMessages(messages.map((message) => ({ id: message.id, role: message.role, content: message.content, attachments: message.attachments || [] })));
      } else {
        await createAIConversation();
      }
    } catch (error) {
      setBackendError(error.message);
    }
  };

  const sendToAI = async (value, attachments = []) => {
    let conversationId = activeAiConversationId;
    if (!conversationId) {
      try {
        conversationId = await createAIConversation();
      } catch (error) {
        setBackendError(error.message);
        return;
      }
    }
    const messageContent = value || (attachments.length ? "Shared a photo." : "");
    const userMsg = { id: Date.now(), role: "user", content: messageContent, attachments };
    const nextMessages = [...aiMessages, userMsg];
    setAiMessages(nextMessages);
    setAiLoading(true);

    // Keep reply style responsive to the conversation without treating rudeness as permission to retaliate.
    const tone = detectTone(value);
    const feeling = nextMartinMood(aiMood, tone);
    const startMood = martinMoodId(feeling);
    setAiMood(feeling);
    if (["rude", "mild", "racist"].includes(tone)) aiLastProvokedRef.current = Date.now();

    try {
      await apiRequest(`/api/ai/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ role: "user", content: messageContent, attachments }),
      });
      const firstName = (authSession?.name || "").split(/[\s@.]/)[0];
      const visionImage = attachments[0]?.dataUrl
        ? await prepareMartinVisionImage(attachments[0].dataUrl)
        : undefined;
      const { text: reply, mood: reported } = await callMartinAI(
        nextMessages.map((m) => ({ role: m.role, content: m.content })),
        { mood: feeling, moodId: startMood, tone, userName: firstName && firstName.length < 20 ? firstName : "" },
        visionImage,
      );
      // Martin judged the tone too, so insults are caught even when no keyword matched.
      const settled = reconcileMartinMood(feeling, tone, reported);
      setAiMood(settled);
      if (martinMoodId(settled) !== "happy" && martinMoodId(settled) !== "kind" && martinMoodId(settled) !== "love") aiLastProvokedRef.current = Date.now();
      const finalId = martinMoodId(settled);
      const { message, title } = await apiRequest(`/api/ai/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ role: "assistant", content: reply }),
      });
      setAiMessages((prev) => [...prev, { id: message.id, role: "assistant", content: reply, mood: finalId }]);
      setAiConversations((previous) => previous.map((conversation) => conversation.id === conversationId
        ? { ...conversation, title, lastMessage: reply, updatedAt: message.createdAt }
        : conversation));
    } catch (error) {
      setAiMessages((prev) => [...prev, {
        id: Date.now() + 1,
        role: "assistant",
        content: `Martin-AI couldn't reply: ${error.message || "Check the API server connection and try again."}`,
        mood: martinMoodId(aiMood),
      }]);
    } finally {
      setAiLoading(false);
    }
  };

  const handleSend = async (chatId, payload) => {
    const chat = chats.find((item) => item.id === chatId);
    if (!chat) return;
    const kind = payload.voice ? "voice"
      : payload.kind === "photo" ? "image"
        : payload.kind === "video" ? "video"
          : payload.kind || "text";
    const text = payload.text || payload.question || payload.fileName || (kind === "location" ? "Location" : kind === "voice" ? "Voice message" : kind === "image" ? "Photo" : kind === "video" ? "Video" : "");
    try {
      const { message } = await apiRequest(chat.isGroup
        ? `/api/groups/${chatId}/messages`
        : `/api/conversations/${chatId}/messages`, {
        method: "POST",
        body: JSON.stringify({ text, kind, payload }),
      });
      const normalized = {
        ...messageFromApi(message, authSession.user.id),
        sender: message.sender,
        senderName: message.sender?.name,
      };
      setChats((previous) => {
        const target = previous.find((item) => item.id === chatId);
        return target ? [{ ...target, messages: [...target.messages, normalized] }, ...previous.filter((item) => item.id !== chatId)] : previous;
      });
      setBackendError("");
      return true;
    } catch (error) {
      setBackendError(error.message);
      return false;
    }
  };

  const openChat = chats.find((c) => c.id === openChatId);

  const handleCreateChat = async (person) => {
    try {
      const { conversation } = await apiRequest("/api/conversations", {
        method: "POST",
        body: JSON.stringify({ userId: person.id }),
      });
      const participant = personFromApi(person);
      const chat = {
        id: conversation.id,
        participantId: participant.id,
        name: participant.username,
        initials: participant.initials,
        grad: participant.grad,
        verified: participant.verified,
        avatarImage: participant.avatarImage,
        online: false,
        typingNow: false,
        messages: [],
        muted: false,
        disappearing: false,
        restricted: false,
        blocked: false,
      };

      setChats((previous) => [chat, ...previous.filter((item) => item.id !== chat.id)]);
      setOpenChatId(chat.id);
      setBackendError("");
      return true;
    } catch (error) {
      setBackendError(error.message);
      return false;
    }
  };

  const handleCreateGroup = async (groupDetails) => {
    try {
      const { group } = await apiRequest("/api/groups", {
        method: "POST",
        body: JSON.stringify(groupDetails),
      });
      const newGroup = {
        id: group.id,
        isGroup: true,
        name: group.name,
        description: group.description,
        memberCount: group.memberCount,
        role: group.role,
        creatorId: group.creatorId,
        initials: group.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase(),
        grad: ["#3FC7BE", "#3D7EFF"],
        online: false,
        typingNow: false,
        messages: [],
        muted: false,
        disappearing: false,
        restricted: false,
        blocked: false,
      };
      setChats((previous) => [newGroup, ...previous]);
      setOpenChatId(group.id);
      setBackendError("");
      return true;
    } catch (error) {
      setBackendError(error.message);
      return error.message || "Group could not be created. Please try again.";
    }
  };

  const handleUpdateChat = (chatId, patch) => {
    setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, ...patch } : c)));
  };

  const handleEditMessage = async (chatId, msgId, newText) => {
    try {
      const { message } = await apiRequest(`/api/conversations/${chatId}/messages/${msgId}`, {
        method: "PATCH",
        body: JSON.stringify({ text: newText }),
      });
      const normalized = messageFromApi(message, authSession.user.id);
      setChats((previous) => previous.map((chat) => chat.id !== chatId ? chat : {
        ...chat,
        messages: chat.messages.map((item) => item.id === msgId ? normalized : item),
      }));
    } catch (error) {
      setBackendError(error.message);
    }
  };

  const handleDeleteMessage = async (chatId, msgId, scope) => {
    const chat = chats.find((item) => item.id === chatId);
    if (!chat) throw new Error("Conversation not found.");
    await apiRequest(chat.isGroup
      ? `/api/groups/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(msgId)}?scope=${encodeURIComponent(scope)}`
      : `/api/conversations/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(msgId)}?scope=${encodeURIComponent(scope)}`, { method: "DELETE" });
    setChats((previous) => previous.map((item) => item.id !== chatId ? item : {
      ...item,
      messages: item.messages.filter((message) => message.id !== msgId),
    }));
  };

  const handleClearChat = async (chatId) => {
    const chat = chats.find((item) => item.id === chatId);
    if (!chat) throw new Error("Conversation not found.");
    await apiRequest(chat.isGroup
      ? `/api/groups/${encodeURIComponent(chatId)}/messages`
      : `/api/conversations/${encodeURIComponent(chatId)}/messages`, { method: "DELETE" });
  };

  const handleDeleteAIMessage = async (messageId, scope) => {
    if (!activeAiConversationId) throw new Error("Martin AI conversation not found.");
    await apiRequest(`/api/ai/conversations/${encodeURIComponent(activeAiConversationId)}/messages/${encodeURIComponent(messageId)}?scope=${encodeURIComponent(scope)}`, { method: "DELETE" });
    setAiMessages((previous) => previous.filter((message) => message.id !== messageId));
  };

  const handleClearAIConversation = async () => {
    if (!activeAiConversationId) throw new Error("Martin AI conversation not found.");
    await apiRequest(`/api/ai/conversations/${encodeURIComponent(activeAiConversationId)}/messages`, { method: "DELETE" });
    setAiMessages([]);
  };

  const handleSaveMedia = async (kind, url, label) => {
    const dataUrl = await readMediaAsDataUrl(url);
    const { item } = await apiRequest("/api/saved-media", {
      method: "POST",
      body: JSON.stringify({ kind, dataUrl, label }),
    });
    setSavedMedia((previous) => [item, ...previous.filter((saved) => saved.id !== item.id)]);
    return item;
  };

  const handleDownloadMedia = (url, label) => downloadMediaToDevice(url, label);

  const handleRemoveSavedMedia = async (mediaId) => {
    await apiRequest(`/api/saved-media/${encodeURIComponent(mediaId)}`, { method: "DELETE" });
    setSavedMedia((previous) => previous.filter((item) => item.id !== mediaId));
  };

  const handleForwardMessage = (message, targetChatId) => {
    const media = messageActionMedia(message);
    const content = { text: message.text || message.content || "Forwarded message", forwarded: true };
    if (media?.kind === "image") Object.assign(content, { kind: "photo", image: media.url, fileName: media.label });
    else if (media?.kind === "video") Object.assign(content, { kind: "video", video: media.url, fileName: media.label });
    else if (media?.kind === "file") Object.assign(content, { kind: "file", fileUrl: media.url, fileName: media.label });
    return handleSend(targetChatId, content);
  };

  const handleForwardToAI = async (message) => {
    try {
      const conversationId = activeAiConversationIdRef.current || await createAIConversation();
      const media = messageActionMedia(message);
      const attachments = [];
      let content = `Forwarded from chat: ${message.text || message.content || media?.label || "Message"}`;
      if (media?.kind === "image") {
        const dataUrl = await readMediaAsDataUrl(media.url);
        if (dataUrl.length <= 5 * 1024 * 1024) attachments.push({ dataUrl, fileName: media.label });
        else content += `\nPhoto link: ${media.url}`;
      } else if (media) {
        content += `\n${media.kind === "video" ? "Video" : "File"} link: ${media.url}`;
      }
      const { message: saved } = await apiRequest(`/api/ai/conversations/${encodeURIComponent(conversationId)}/messages`, {
        method: "POST",
        body: JSON.stringify({ role: "user", content, attachments }),
      });
      if (activeAiConversationIdRef.current === conversationId) {
        setAiMessages((previous) => [...previous, { id: saved.id, role: "user", content, attachments: saved.attachments || [] }]);
      }
      return true;
    } catch (error) {
      setBackendError(error.message);
      return false;
    }
  };

  const handlePollVote = (chatId, msgId, optionIndex) => {
    apiRequest(`/api/conversations/${chatId}/messages/${msgId}/votes`, {
      method: "POST",
      body: JSON.stringify({ optionIndex }),
    }).then(({ options, voted }) => {
      setChats((previous) => previous.map((chat) => chat.id !== chatId ? chat : {
        ...chat,
        messages: chat.messages.map((message) => message.id === msgId ? { ...message, options, voted } : message),
      }));
    }).catch((error) => setBackendError(error.message));
  };

  const postPayload = (payload) => ({
    caption: payload.caption || "",
    type: payload.type || "text",
    media: payload.media || (payload.image ? [{ dataUrl: payload.image, isVideo: false, filter: payload.filterCss }] :
      payload.video ? [{ dataUrl: payload.video, isVideo: true, filter: payload.filterCss }] : []),
    tags: payload.tagged || [],
    location: payload.location || "",
    music: payload.music || null,
  });

  const handleCreatePost = async (payload) => {
    try {
      const { post } = await apiRequest("/api/posts", {
        method: "POST",
        body: JSON.stringify(postPayload(payload)),
      });
      const createdPost = postFromApi(post);
      setPosts((previous) => [createdPost, ...previous]);
      setProfilePosts((previous) => [createdPost, ...previous]);
      setComposerMusic(null);
      setComposerTarget(null);
    } catch (error) {
      setBackendError(error.message);
    }
  };

  const handleUpdatePost = async (postId, payload) => {
    try {
      const { post } = await apiRequest(`/api/posts/${postId}`, {
        method: "PATCH",
        body: JSON.stringify(postPayload(payload)),
      });
      const updatedPost = postFromApi(post);
      setPosts((previous) => previous.map((item) => item.id === postId ? updatedPost : item));
      setProfilePosts((previous) => previous.map((item) => item.id === postId ? updatedPost : item));
      setComposerMusic(null);
      setComposerTarget(null);
    } catch (error) {
      setBackendError(error.message);
    }
  };

  const handleDeletePost = async (postId) => {
    try {
      await apiRequest(`/api/posts/${postId}`, { method: "DELETE" });
      setPosts((previous) => previous.filter((post) => post.id !== postId));
      setProfilePosts((previous) => previous.filter((post) => post.id !== postId));
    } catch (error) {
      setBackendError(error.message);
    }
  };

  const handleToggleLike = async (postId, liked) => {
    try {
      const result = await apiRequest(`/api/posts/${postId}/likes`, { method: liked ? "POST" : "DELETE" });
      setPosts((previous) => previous.map((post) => post.id === postId
        ? { ...post, liked: result.liked, likes: result.count }
        : post));
      return result;
    } catch (error) {
      setBackendError(error.message);
      throw error;
    }
  };

  const handlePostInteraction = async (postId, interaction, enabled) => {
    try {
      const result = await apiRequest(`/api/posts/${postId}/${interaction}`, {
        method: enabled ? "POST" : "DELETE",
      });
      const key = interaction === "bookmarks" ? "saved" : "reposted";
      setPosts((previous) => previous.map((post) => post.id === postId ? { ...post, [key]: result[key] } : post));
      return result;
    } catch (error) {
      setBackendError(error.message);
      throw error;
    }
  };

  const handleLoadComments = async (postId) => {
    const { comments } = await apiRequest(`/api/posts/${postId}/comments`);
    return comments.map((comment) => ({
      ...comment,
      user: comment.user.username,
      initials: comment.user.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase(),
      image: comment.user.avatarUrl,
      grad: personFromApi(comment.user).grad,
      kind: comment.kind,
      ...comment.payload,
      time: relativeTime(comment.createdAt),
      likes: 0,
    }));
  };

  const handleAddComment = async (postId, payload) => {
    const { comment } = await apiRequest(`/api/posts/${postId}/comments`, {
      method: "POST",
      body: JSON.stringify({
        text: payload.text || "",
        kind: payload.kind || "text",
        payload: Object.fromEntries(Object.entries(payload).filter(([key]) => key !== "kind" && key !== "text")),
      }),
    });
    setPosts((previous) => previous.map((post) => post.id === postId ? { ...post, comments: post.comments + 1 } : post));
    return {
      ...comment,
      user: comment.user.username,
      initials: comment.user.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase(),
      image: comment.user.avatarUrl,
      grad: personFromApi(comment.user).grad,
      kind: comment.kind,
      ...comment.payload,
      time: "now",
      likes: 0,
    };
  };

  const handleDeleteComment = async (postId, commentId) => {
    await apiRequest(`/api/comments/${commentId}`, { method: "DELETE" });
    setPosts((previous) => previous.map((post) => post.id === postId ? { ...post, comments: Math.max(0, post.comments - 1) } : post));
  };

  const handleStartVideoView = async (postId) => apiRequest(`/api/creator/videos/${postId}/view/start`, { method: "POST" });

  const handleCompleteVideoView = async (postId, sessionId) =>
    apiRequest(`/api/creator/videos/${postId}/view/${sessionId}/complete`, { method: "POST" });

  const handleStartPromotedVideoView = async (campaignId, deliveryId) =>
    apiRequest(`/api/promotions/campaigns/${campaignId}/views/${deliveryId}/start`, { method: "POST" });

  const handleCompletePromotedVideoView = async (campaignId, deliveryId) =>
    apiRequest(`/api/promotions/campaigns/${campaignId}/views/${deliveryId}/complete`, { method: "POST" });

  const handleShareVideo = async (postId, caption) => {
    const shareData = {
      title: "Converse video",
      text: caption || "Watch this video on Converse",
      url: window.location.origin,
    };
    if (navigator.share) await navigator.share(shareData);
    else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(shareData.url);
    else throw new Error("Sharing is not supported by this browser.");
    await apiRequest(`/api/creator/videos/${postId}/share`, { method: "POST" });
  };

  const handleToggleFollow = async (user) => {
    try {
      const wasFollowing = Boolean(user.isFollowing);
      const wasRequested = Boolean(user.followRequestPending);
      const result = await apiRequest(`/api/users/${user.id}/follow`, {
        method: wasFollowing || wasRequested ? "DELETE" : "POST",
      });
      const refreshed = await apiRequest(`/api/users/${encodeURIComponent(user.username)}`);
      const refreshedPerson = personFromApi(refreshed.user);
      setViewingProfile((current) => current?.id === user.id
        ? { ...current, ...refreshedPerson, posts: refreshed.posts.map(postFromApi) }
        : current);
      const followerDelta = result.following === wasFollowing ? 0 : result.following ? 1 : -1;
      setProfile((current) => ({
        ...current,
        following: Math.max(0, current.following + followerDelta),
      }));
      setBackendError("");
      return result;
    } catch (error) {
      setBackendError(error.message);
      throw error;
    }
  };

  const handleLoadConnections = async (userId, kind) => {
    const { users } = await apiRequest(`/api/users/${userId}/${kind}`);
    return users.map(personFromApi);
  };

  const handleSaveProfile = async (updated) => {
    const { user } = await apiRequest("/api/users/me", {
      method: "PUT",
      body: JSON.stringify({
        name: updated.name,
        username: updated.username,
        bio: updated.bio,
        avatarUrl: updated.avatarImage,
        coverUrl: updated.coverImage,
        avatarGrad: updated.avatarGrad,
        coverGrad: updated.coverGrad,
      }),
    });
    setProfile((current) => ({
      ...current,
      ...updated,
      name: user.name,
      username: user.username,
      bio: user.bio,
      followers: user.followers,
      following: user.following,
      id: user.id,
      verified: user.verified || null,
      avatarImage: user.avatarUrl,
      coverImage: user.coverUrl,
      avatarGrad: user.avatarGrad,
      coverGrad: user.coverGrad,
    }));
    setAuthSession((current) => current ? { ...current, name: user.name, user } : current);
  };

  const handleRegisterPasskey = async () => {
    const options = await apiRequest("/api/auth/passkeys/registration/options", { method: "POST" });
    const response = await startRegistration({ optionsJSON: options });
    await apiRequest("/api/auth/passkeys/registration/verify", {
      method: "POST",
      body: JSON.stringify(response),
    });
  };

  const handleOpenStory = (index) => {
    const otherStories = STORIES.filter((s) => !s.you && !s.live);
    setStoryViewer({ stories: otherStories, startIndex: index });
  };

  const handleOpenVideoFeed = (postId, mediaIndex = 0) => {
    const list = [];
    feedPosts.forEach((p) => {
      if (p.media && p.media.length > 0) {
        p.media.forEach((m, i) => {
          if (m.isVideo) {
            list.push({
              id: `${p.id}-${i}`,
              postId: p.id,
              mediaIndex: i,
              video: m.dataUrl,
              filter: m.filter || "none",
              user: p.user,
              initials: p.initials,
              avatarGrad: p.avatarGrad,
              avatarImage: p.avatarImage,
              verified: p.verified,
              caption: p.caption,
              likes: p.likes,
              comments: p.comments,
              liked: p.liked,
              sponsored: p.sponsored,
              sponsorCampaignId: p.sponsorCampaignId,
              deliveryId: p.deliveryId,
            });
          }
        });
      } else if (p.video) {
        list.push({
          id: `${p.id}-0`,
          postId: p.id,
          mediaIndex: 0,
          video: p.video,
          filter: p.filterCss || "none",
          user: p.user,
          initials: p.initials,
          avatarGrad: p.avatarGrad,
          avatarImage: p.avatarImage,
          verified: p.verified,
          caption: p.caption,
          likes: p.likes,
          comments: p.comments,
          liked: p.liked,
          sponsored: p.sponsored,
          sponsorCampaignId: p.sponsorCampaignId,
          deliveryId: p.deliveryId,
        });
      }
    });
    const startIndex = list.findIndex((v) => v.postId === postId && v.mediaIndex === mediaIndex);
    if (startIndex === -1) return;
    setVideoFeedViewer({ videos: list, startIndex });
  };

  const handleUseSound = (sound) => {
    setComposerMusic({ ...sound, licenseConfirmed: true });
    setComposerTarget("new");
    setActive("profile");
  };

  const handleViewMyStory = () => {
    if (myStories.length === 0) return;
    setStoryViewer({
      stories: myStories.map((s) => ({ id: s.id, name: "Your story", username: profile.username, verified: profile.verified, initials: "YOU", type: s.type, image: s.image, video: s.video, avatarImage: profile.avatarImage, grad: profile.avatarGrad, mine: true })),
      startIndex: 0,
    });
  };

  const storyIdCounter = useRef(0);
  const handleAddStory = (storyData) => {
    storyIdCounter.current += 1;
    setMyStories((prev) => [...prev, { id: Date.now() * 1000 + storyIdCounter.current, ...storyData }]);
  };

  const handleDeleteStory = (storyId) => {
    setMyStories((prev) => prev.filter((s) => s.id !== storyId));
  };

  const handleForwardStory = (story, targetChatId) => {
    const isVideo = story.type === "video" || !!story.video;
    const newMsg = {
      id: Date.now(),
      from: "me",
      time: "Now",
      status: "sent",
      forwarded: true,
      kind: isVideo ? "video" : "photo",
      image: isVideo ? undefined : story.image,
      video: isVideo ? story.video : undefined,
    };
    setChats((prev) => prev.map((c) => (c.id === targetChatId ? { ...c, messages: [...c.messages, newMsg] } : c)));
  };

  const switchToAccount = (target) => {
    setOtherAccounts((prev) => [...prev.filter((a) => a.username !== target.username), profile]);
    setProfile(target);
  };

  const addAccount = (basicInfo) => {
    switchToAccount({
      ...basicInfo,
      bio: "",
      followers: 0,
      following: 0,
      verified: null,
      avatarGrad: AVATAR_GRAD_OPTIONS[Math.floor(Math.random() * AVATAR_GRAD_OPTIONS.length)],
      coverGrad: COVER_GRAD_OPTIONS[Math.floor(Math.random() * COVER_GRAD_OPTIONS.length)],
      avatarImage: null,
      coverImage: null,
    });
  };

  const toggleConnection = (key) => setConnections((prev) => ({ ...prev, [key]: !prev[key] }));

  const handleLogout = async (revokeSession = true) => {
    if (revokeSession) {
      try {
        const response = await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
        if (!response.ok) throw new Error(`Logout failed (${response.status}).`);
      } catch (error) {
        console.error("Could not revoke the Converse session:", error);
      }
    }
    setSettingsOpen(false);
    setActive("home");
    setAiMessages([]);
    setAiConversations([]);
    setActiveAiConversationId(null);
    setAiMood(MARTIN_INITIAL_MOOD);
    setProfilePosts([]);
    setNotifs((previous) => previous.filter((notification) => notification.type !== "profile_view"));
    setImagePreview(null);
    setAuthSession(null);
    setPhase("login");
  };

  const handleDeleteAccount = async (confirmation) => {
    await apiRequest("/api/users/me", {
      method: "DELETE",
      body: JSON.stringify({ confirmation }),
    });
    await handleLogout(false);
  };

  const openProfile = async (personLike) => {
    const username = personLike.username || personLike.name;
    if (username === profile.username) {
      setViewingProfile(null);
      setActive("profile");
      return;
    }
    try {
      const { user, posts: userPosts } = await apiRequest(`/api/users/${encodeURIComponent(username)}`);
      setViewingProfile({ ...personFromApi(user), posts: userPosts.map(postFromApi) });
    } catch (error) {
      setBackendError(error.message);
    }
  };

  const openGroupFromSearch = (group) => {
    setActive("chats");
    setOpenChatId(group.id);
  };

  const messageFromProfile = async () => {
    if (!viewingProfile) return;
    const p = viewingProfile;
    if (p.id === authSession?.user?.id) return;
    setViewingProfile(null);
    setActive("chats");
    await handleCreateChat(p);
  };

  const screenContent = {
    home: <HomeScreen t={t} posts={feedPosts} onOpenProfile={openProfile} myUsername={profile.username} myAvatarGrad={profile.avatarGrad} myAvatarImage={profile.avatarImage} onEditPost={(id) => setComposerTarget(id)} onDeletePost={handleDeletePost} onToggleLike={handleToggleLike} onToggleSave={(id, enabled) => handlePostInteraction(id, "bookmarks", enabled)} onToggleRepost={(id, enabled) => handlePostInteraction(id, "reposts", enabled)} onLoadComments={handleLoadComments} onAddComment={handleAddComment} onDeleteComment={handleDeleteComment} onOpenVideoFeed={handleOpenVideoFeed} onUseSound={handleUseSound} dataSaver={dataSaverEnabled} />,
    search: <SearchScreen t={t} onOpenProfile={openProfile} onOpenGroup={openGroupFromSearch} onToggleFollow={handleToggleFollow} />,
    ai: <MartinAIScreen messages={aiMessages} loading={aiLoading} onSend={sendToAI} onSaveGenerated={saveGeneratedMedia} conversations={aiConversations} activeConversationId={activeAiConversationId} allChats={chats} savedMedia={savedMedia} dataSaver={dataSaverEnabled} onClearChat={handleClearAIConversation} onDeleteMessage={handleDeleteAIMessage} onForwardMessage={handleForwardMessage} onSaveMedia={handleSaveMedia} onDownloadMedia={handleDownloadMedia} onRemoveSavedMedia={handleRemoveSavedMedia} onSelectConversation={selectAIConversation} onNewConversation={createAIConversation} onRenameConversation={renameAIConversation} onDeleteConversation={deleteAIConversation} onPreviewImage={(image, title) => setImagePreview({ image, title })} appearance={appSettings} moodId={martinMoodId(aiMood)} t={t} />,
    chats: <ChatListScreen chats={chats} onOpen={setOpenChatId} onCreate={handleCreateChat} onCreateGroup={handleCreateGroup} stories={myStories} storyActions={{ onGoLive: () => setGoingLive(true), onOpenLive: setLiveViewing, onOpenStory: handleOpenStory, onAddStory: handleAddStory, onViewMyStory: handleViewMyStory, dataSaver: dataSaverEnabled }} t={t} />,
    notifs: <AlertsScreen notifs={notifs} setNotifs={setNotifs} onOpenProfile={openProfile} onMarkProfileViewsRead={markProfileViewsRead} t={t} />,
    profile: <ProfileScreen profile={profile} posts={profilePosts} onNewPost={() => setComposerTarget("new")} onEditPost={(id) => setComposerTarget(id)} onDeletePost={handleDeletePost} onSaveProfile={handleSaveProfile} onLoadConnections={handleLoadConnections} onOpenProfile={openProfile} onRegisterPasskey={handleRegisterPasskey} onOpenSettings={() => setSettingsOpen(true)} onPreviewImage={(image, title) => setImagePreview({ image, title })} t={t} />,
    creator: <CreatorStudio t={t} onGoLive={() => setGoingLive(true)} onWatchLive={setLiveViewing} onBack={() => setActive("profile")} />,
  };

  return (
    <div
      className="converse-root"
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#000000",
        padding: compact ? 0 : 24,
        transition: "background 0.5s ease",
        overflow: "hidden",
      }}
    >
      <style>{`
        ${FONT_IMPORT}
        * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
        html, body { margin: 0; padding: 0; overscroll-behavior: none; -webkit-text-size-adjust: 100%; }
        .converse-root { height: 100vh; height: 100dvh; }
        /* iOS Safari zooms the whole page when a focused field is under 16px, which shoved the app off-screen */
        @media (max-width: ${COMPACT_MAX_WIDTH}px) {
          .converse-root input, .converse-root textarea, .converse-root select { font-size: 16px !important; }
        }
        ::-webkit-scrollbar { display: none; }
        @keyframes convBounce { 0%, 60%, 100% { transform: translateY(0); opacity: 0.5; } 30% { transform: translateY(-4px); opacity: 1; } }
        @keyframes convPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
        @keyframes floatUp { 0% { transform: translateY(0) scale(0.7); opacity: 1; } 100% { transform: translateY(-190px) scale(1.15); opacity: 0; } }
        @keyframes heartPop { 0% { transform: scale(0.3); opacity: 0; } 30% { transform: scale(1.15); opacity: 1; } 45% { transform: scale(0.95); } 60% { transform: scale(1.05); } 100% { transform: scale(1); opacity: 0; } }
        @keyframes convPreviewIn { from { opacity: 0; } to { opacity: 1; } }
      `}</style>

      <PhoneFrame t={t} reduceMotion={reduceMotion} largerText={largerText} compact={compact} viewportH={vp.h}>
        {phase === "splash" && <Splash theme={theme} onDone={() => setPhase("login")} />}

        {phase === "login" && (
          <LoginScreen
            t={t}
            themeMode={themeMode}
            setThemeMode={setThemeMode}
            language={language}
            setLanguage={setLanguage}
            onAuthenticated={(session) => {
              setAuthSession(session);
              if (session.user) {
                setProfile((current) => ({
                  ...current,
                  name: session.user.name,
                  username: session.user.username,
                  bio: session.user.bio,
                  avatarImage: session.user.avatarUrl,
                  coverImage: session.user.coverUrl,
                  avatarGrad: session.user.avatarGrad || current.avatarGrad,
                  coverGrad: session.user.coverGrad || current.coverGrad,
                  followers: session.user.followers,
                  following: session.user.following,
                  id: session.user.id,
                  verified: session.user.verified || null,
                }));
              }
              setPhase("app");
            }}
          />
        )}

        {phase === "app" && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, position: "relative" }}>
            {backendError && (
              <div role="alert" style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", background: "rgba(255,77,77,0.12)", borderBottom: `1px solid ${t.divider}`, color: "#FF6A6A", fontFamily: "'Inter', sans-serif", fontSize: 11.5 }}>
                <span style={{ flex: 1 }}>{backendError}</span>
                <button onClick={() => setBackendError("")} aria-label="Dismiss error" style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", display: "flex" }}><X size={14} /></button>
              </div>
            )}
            <div style={{ flex: 1, minHeight: 0, overflowY: active === "ai" ? "hidden" : "auto", paddingBottom: active === "ai" ? 0 : 90 }}>{screenContent[active]}</div>
            <BottomNav active={active} setActive={setActive} unreadCount={notifs.filter((n) => n.unread).length} onCreate={() => setCreateMenuOpen(true)} t={t} />

            {openChat && (
              <ChatConversation
                chat={openChat}
                allChats={chats}
                appearance={appSettings}
                savedMedia={savedMedia}
                dataSaver={dataSaverEnabled}
                onBack={() => setOpenChatId(null)}
                onSend={handleSend}
                onVotePoll={handlePollVote}
                onOpenProfile={openProfile}
                onUpdateChat={handleUpdateChat}
                onUpdateAppearance={updateAppSettings}
                onClearChat={handleClearChat}
                onEditMessage={handleEditMessage}
                onDeleteMessage={handleDeleteMessage}
                onForwardMessage={handleForwardMessage}
                onForwardToAI={handleForwardToAI}
                onSaveMedia={handleSaveMedia}
                onDownloadMedia={handleDownloadMedia}
                onRemoveSavedMedia={handleRemoveSavedMedia}
                onPreviewImage={(image, title) => setImagePreview({ image, title })}
                t={t}
              />
            )}

            {liveViewing && <LiveKitViewerScreen story={liveViewing} onClose={() => setLiveViewing(null)} t={t} />}
            {goingLive && <LiveKitBroadcasterScreen onClose={() => setGoingLive(false)} t={t} />}

            {storyViewer && (
              <StoryViewerScreen
                stories={storyViewer.stories}
                startIndex={storyViewer.startIndex}
                onClose={() => setStoryViewer(null)}
                chats={chats}
                onDeleteStory={handleDeleteStory}
                onForwardStory={handleForwardStory}
                t={t}
              />
            )}

            {videoFeedViewer && (
              <VideoFeedScreen
                videos={videoFeedViewer.videos}
                startIndex={videoFeedViewer.startIndex}
                onClose={() => setVideoFeedViewer(null)}
                onOpenProfile={openProfile}
                myUsername={profile.username}
                myAvatarGrad={profile.avatarGrad}
                myAvatarImage={profile.avatarImage}
                onToggleLike={handleToggleLike}
                onLoadComments={handleLoadComments}
                onAddComment={handleAddComment}
                onDeleteComment={handleDeleteComment}
                onShare={handleShareVideo}
                onStartView={handleStartVideoView}
                onCompleteView={handleCompleteVideoView}
                onStartPromotedView={handleStartPromotedVideoView}
                onCompletePromotedView={handleCompletePromotedVideoView}
                autoplay={autoplayEnabled}
                dataSaver={dataSaverEnabled}
                t={t}
              />
            )}

            {viewingProfile && (
              <OtherProfileScreen user={viewingProfile} onBack={() => setViewingProfile(null)} onMessage={messageFromProfile} onToggleFollow={handleToggleFollow} onLoadConnections={handleLoadConnections} onOpenProfile={openProfile} onPreviewImage={(image, title) => setImagePreview({ image, title })} t={t} />
            )}

            {composerTarget && (
              <CreatePostModal
                editingPost={composerTarget !== "new" && composerTarget !== "reel" ? posts.find((p) => p.id === composerTarget) || profilePosts.find((p) => p.id === composerTarget) : null}
                reelMode={composerTarget === "reel"}
                onClose={() => setComposerTarget(null)}
                onSubmit={(payload) => (composerTarget !== "new" && composerTarget !== "reel" ? handleUpdatePost(composerTarget, payload) : handleCreatePost(payload))}
                initialMusic={composerMusic}
                availableSounds={posts}
                dataSaver={dataSaverEnabled}
                t={t}
              />
            )}

            {createMenuOpen && (
              <CreateMenuSheet
                onClose={() => setCreateMenuOpen(false)}
                onChoose={(target) => { setCreateMenuOpen(false); setComposerTarget(target); }}
                t={t}
              />
            )}

            {settingsOpen && (
              <SettingsScreen
                t={t}
                theme={theme}
                themeMode={themeMode}
                setThemeMode={setThemeMode}
                twoFA={twoFA}
                setTwoFA={setTwoFA}
                profile={profile}
                onViewProfile={() => { setSettingsOpen(false); setActive("profile"); }}
                onBack={() => setSettingsOpen(false)}
                onLogout={handleLogout}
                onDeactivate={() => {}}
                onDelete={handleDeleteAccount}
                chats={chats}
                onUpdateChat={handleUpdateChat}
                appSettings={appSettings}
                updateAppSettings={updateAppSettings}
                reduceMotion={reduceMotion}
                setReduceMotion={setReduceMotion}
                largerText={largerText}
                setLargerText={setLargerText}
                language={language}
                setLanguage={setLanguage}
                otherAccounts={otherAccounts}
                onSwitchAccount={switchToAccount}
                onAddAccount={addAccount}
                connections={connections}
                onToggleConnection={toggleConnection}
                paymentMethods={paymentMethods}
                setPaymentMethods={setPaymentMethods}
                isPremium={isPremium}
                setIsPremium={setIsPremium}
                posts={[...profilePosts, ...posts]}
                onOpenCreator={() => { setSettingsOpen(false); setActive("creator"); }}
              />
            )}
            {imagePreview && <ImagePreview image={imagePreview.image} title={imagePreview.title} onClose={() => setImagePreview(null)} />}
          </div>
        )}
      </PhoneFrame>
    </div>
  );
}