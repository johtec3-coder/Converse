export const FILTER_CATEGORIES = [
  "Colour filters",
  "Black-and-white filters",
  "Beauty filters",
  "Face effects",
  "Cinematic filters",
  "Vintage and retro filters",
  "Creative colour effects",
  "Lighting filters",
  "Nature and outdoor filters",
  "Food filters",
  "Special effects",
  "AI-powered effects",
  "Social media-style effects",
];

const CATEGORY_FILTERS = [
  "Original|Vivid|Warm|Cool|Cream|Caramel|Fresh|Amber|Honey|Rose|Peach|Lavender|Cocoa|Mocha|Espresso|Vintage|Retro|Film|Cinematic|Golden Hour|Soft Glow|Dreamy|Pastel|Matte|Faded|Classic|Natural|Vibrant|Dramatic|Soft Focus",
  "Mono|Noir|Classic B&W|Silver Screen|High Contrast|Soft Monochrome|Vintage B&W|Film Noir|Darkroom|Greyscale",
  "Smooth Skin|Soft Skin|Natural Beauty|Flawless|Radiant Skin|Skin Glow|Face Brightening|Complexion|Clear Skin|Beauty Glow|Glamour|Natural Makeup|Full Glam|Rosy Cheeks|Blush|Lip Tint|Eyelash Enhancement|Eye Brightening|Contour|Beauty Retouch",
  "Big Eyes|Small Face|Face Slimming|Face Symmetry|Freckles|Beauty Marks|Face Sparkles|Blushing Face|Face Morph|Age Transformation|Baby Face|Older Face|Gender Swap|Cartoon Face|Anime Face|Doll Face|Alien Face|Funny Face|Big Mouth|Tiny Head",
  "Hollywood|Teal and Orange|Movie Night|Film Grain|Vintage Cinema|Sunset Cinema|Moody Blue|Dark Cinematic|Golden Cinema|Dream Cinema|Filmic|Action Movie|Romantic Cinema|Thriller|Soft Cinema",
  "1990s|1980s|Y2K|VHS|Polaroid|Disposable Camera|Old Film|Retro Flash|Analog|Sepia|Faded Memories|Nostalgia|Dusty Film|Grainy Retro|Retro Sunset",
  "Rainbow|Neon Glow|Cyberpunk|RGB Split|Chromatic Aberration|Colour Splash|Duotone|Negative|Invert Colours|Thermal Vision|Infrared|Ultraviolet|Holographic|Glitch|Pixelate",
  "Golden Hour|Blue Hour|Sunset Glow|Sunrise Glow|Soft Light|Studio Light|Ring Light|Flash Photography|Lens Flare|Light Leak|Sun Flare|Dream Glow|Bloom|Candlelight|Spotlight",
  "Tropical|Forest Green|Ocean Blue|Beach Glow|Spring Bloom|Autumn Leaves|Winter Frost|Summer Vibes|Rainy Day|Misty Morning|Mountain Air|Desert Gold|Flower Garden|Emerald Green|Natural Landscape",
  "Foodie|Delicious|Restaurant|Warm Food|Fresh Food|Food Pop|Extra Saturation|Bright Kitchen|Golden Food|Sweet Treat|Coffee Tone|Bakery Glow|Rich Colours|Food Macro|Natural Food",
  "Green Screen|Background Blur|Background Replacement|Mirror|Clone|Double Exposure|Motion Blur|Slow Shutter|Freeze Frame|Ghost Trail|Motion Trail|Floating Objects|Particle Explosion|Snowfall|Rain Effect|Fire Effect|Smoke Effect|Sparkle Effect|Confetti|Heart Overlay",
  "AI Avatar|AI Portrait|AI Anime|AI Cartoon|AI Hairstyle|AI Makeup|AI Outfit|AI Background|AI Photo Animation|AI Face Transformation|AI Fantasy Portrait|AI Cyberpunk|AI Painting|AI Sketch|AI Character",
  "Face Zoom|Auto Beauty|Smile Effect|Eye Colour Change|Hair Colour Change|Hair Length Change|Makeup Transformation|Outfit Transition|Photo Motion|Beat Sync|Flash Transition|Shake Effect|Camera Zoom|3D Zoom|Split Screen",
];

const NEEDS_ADVANCED_TECH = new Map([
  [2, new Set(CATEGORY_FILTERS[2].split("|"))],
  [3, new Set(CATEGORY_FILTERS[3].split("|"))],
  [4, new Set(["Film Grain"])],
  [5, new Set(["VHS", "Polaroid", "Disposable Camera", "Old Film", "Retro Flash", "Analog", "Dusty Film", "Grainy Retro"])],
  [6, new Set(["RGB Split", "Chromatic Aberration", "Colour Splash", "Duotone", "Thermal Vision", "Infrared", "Ultraviolet", "Holographic", "Glitch", "Pixelate"])],
  [7, new Set(["Lens Flare", "Light Leak", "Sun Flare", "Bloom"])],
  [10, new Set(CATEGORY_FILTERS[10].split("|"))],
  [11, new Set(CATEGORY_FILTERS[11].split("|"))],
  [12, new Set(CATEGORY_FILTERS[12].split("|"))],
]);

const PROFILES = [
  ["saturate(1.38) contrast(1.06)", "sepia(0.22) saturate(1.24)", "hue-rotate(-8deg) saturate(1.18)", "hue-rotate(12deg) saturate(1.12)", "contrast(0.92) saturate(0.92)", "sepia(0.32) contrast(1.08)", "brightness(1.06) saturate(1.2)", "contrast(1.18) saturate(1.26)"],
  ["grayscale(1)", "grayscale(1) contrast(1.32)", "grayscale(1) contrast(0.88) brightness(1.06)", "grayscale(1) contrast(1.16) brightness(0.9)"],
  [], [],
  ["contrast(1.16) saturate(0.9)", "hue-rotate(145deg) saturate(1.24) contrast(1.08)", "contrast(1.24) brightness(0.9) saturate(0.88)", "sepia(0.18) contrast(1.14)", "hue-rotate(-12deg) saturate(1.2) brightness(1.04)"],
  ["sepia(0.28) contrast(0.92) saturate(0.86)", "sepia(0.16) saturate(1.32) contrast(1.08)", "hue-rotate(12deg) saturate(1.3) contrast(1.05)", "sepia(0.38) contrast(1.14) brightness(0.96)"],
  ["saturate(1.55) hue-rotate(8deg)", "saturate(1.38) contrast(1.12) hue-rotate(-12deg)", "hue-rotate(28deg) saturate(1.45)", "grayscale(1) invert(1)", "invert(1)", "hue-rotate(195deg) saturate(1.65)"],
  ["sepia(0.28) saturate(1.28) brightness(1.08)", "hue-rotate(188deg) saturate(0.92) brightness(1.08)", "sepia(0.18) saturate(1.48) brightness(1.12)", "brightness(1.12) contrast(0.92)", "brightness(1.08) saturate(1.12)", "contrast(1.12) brightness(1.16)", "sepia(0.34) brightness(0.92)"],
  ["saturate(1.35) hue-rotate(8deg)", "hue-rotate(24deg) saturate(1.24)", "hue-rotate(170deg) saturate(1.25)", "sepia(0.18) saturate(1.32) brightness(1.06)", "saturate(1.18) brightness(1.06)", "hue-rotate(-8deg) saturate(1.3)", "hue-rotate(40deg) saturate(0.9) brightness(1.1)"],
  ["saturate(1.4) contrast(1.06)", "sepia(0.22) saturate(1.34) brightness(1.04)", "brightness(1.12) saturate(1.08)", "saturate(1.65) contrast(1.08)", "hue-rotate(-8deg) saturate(1.3)", "sepia(0.3) saturate(1.25)"],
  [], [], ["saturate(1.1) contrast(1.06)"],
];

function filterCss(categoryIndex, itemIndex, name) {
  if (name === "Original") return "none";
  if (name === "Negative" || name === "Invert Colours") return "invert(1)";
  const profiles = PROFILES[categoryIndex];
  const profile = profiles[itemIndex % profiles.length];
  const variation = ((itemIndex % 5) - 2) * 0.025;
  return variation ? `${profile} brightness(${(1 + variation).toFixed(3)})` : profile;
}

export const MEDIA_FILTERS = CATEGORY_FILTERS.flatMap((names, categoryIndex) =>
  names.split("|").map((name, itemIndex) => {
    const unsupported = NEEDS_ADVANCED_TECH.get(categoryIndex)?.has(name) || false;
    return {
      id: `${categoryIndex}-${itemIndex}`,
      name,
      category: FILTER_CATEGORIES[categoryIndex],
      categoryIndex,
      css: unsupported ? null : filterCss(categoryIndex, itemIndex, name),
      requirement: unsupported
        ? categoryIndex === 2 || categoryIndex === 3 || name.includes("Face") || name.includes("Eye") || name.includes("Hair")
          ? "Requires face landmarks / segmentation"
          : categoryIndex === 11 || name.startsWith("AI ")
            ? "Requires an AI model or service"
            : "Requires compositing or motion tracking"
        : null,
    };
  }),
);
