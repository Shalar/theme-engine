// Server-side entry: unpacks and checks theme bundles (.zip with theme.json and images). Uses
// @diademwom/icon-resolver/server, which imports Node built-ins; don't bundle this entry for browsers.
export { CheckedImage, type ImageContentType } from './bundle/CheckedImage.js';
export { DEFAULT_BUNDLE_LIMITS, readThemeBundle } from './bundle/readThemeBundle.js';
export type { BundleLimits, ThemeBundleOptions, ThemeBundleResult } from './bundle/readThemeBundle.js';
