export const PROTOCOL_VERSION = 1 as const;

export const NATIVE_HOST_NAME = "com.arcwright.chrome_bridge" as const;

export const SHARED_GROUP_TITLE = "T3 Shared" as const;

export const EXTENSION_ID = "ekcglkjkbmljbnfmbjpdppbffljklekg" as const;

// Public RSA SPKI (DER base64) used only to pin the unpacked Chrome extension ID.
// The corresponding private key was discarded immediately on generation.
export const EXTENSION_PUBLIC_KEY_B64 =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAw1dllplJXoAJrrqd8bMC/MB//GiNAk8/PIdFhOpUWgZ0HI2g14GxTM574zgU+SZaKPbJRHbZUtdO76dt8ySh/T58M4iNo8kdO5NglKuPRiaveqgLAd08hGBydQ+y6lEIYDTibVYiX12Z8b6sm90ZY/m7mVR1NYZoc3YtdNSXFuWQuSsBS/FN6Sqyv5/IO4ef/ZPBgvSIIBgmR9AbfvnBrdqMOjwzyq28nCFmkJQ565I6cOukL2t9R/0XE4ejiCKWs1s8xmc2OoLc5+9DbQ/HZv9ou3xiawyf2ktLjzSB/lDt3oKztkhCnnFESxj82M0Tjdtn2rSQIF95IT0qtvvbMwIDAQAB" as const;

export const SNAPSHOT_MAX_CHARS = 20_000;
export const EVALUATE_MAX_BYTES = 64 * 1024;
export const MAX_NATIVE_TO_CHROME_BYTES = 1024 * 1024;
export const MAX_CHROME_TO_NATIVE_BYTES = 16 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 15_000;
export const MAX_TIMEOUT_MS = 60_000;

export interface ViewportPresetDimensions {
  readonly width: number;
  readonly height: number;
}

export const VIEWPORT_PRESETS = {
  "iphone-se": { width: 375, height: 667 },
  "iphone-xr": { width: 414, height: 896 },
  "iphone-12-pro": { width: 390, height: 844 },
  "iphone-14-pro-max": { width: 430, height: 932 },
  "pixel-7": { width: 412, height: 915 },
  "samsung-galaxy-s8-plus": { width: 360, height: 740 },
  "samsung-galaxy-s20-ultra": { width: 412, height: 915 },
  "ipad-mini": { width: 768, height: 1024 },
  "ipad-air": { width: 820, height: 1180 },
  "ipad-pro": { width: 1024, height: 1366 },
  "surface-pro-7": { width: 912, height: 1368 },
  "surface-duo": { width: 540, height: 720 },
  "galaxy-z-fold-5": { width: 344, height: 882 },
  "asus-zenbook-fold": { width: 853, height: 1280 },
  "samsung-galaxy-a51-71": { width: 412, height: 914 },
  "nest-hub": { width: 1024, height: 600 },
  "nest-hub-max": { width: 1280, height: 800 },
} as const satisfies Record<string, ViewportPresetDimensions>;

export type ViewportPresetName = keyof typeof VIEWPORT_PRESETS;
