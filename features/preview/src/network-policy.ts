// jini-first: glue — Jenzi's app previews share this policy and supply their own published origins.
export function previewContentSecurityPolicy({ assetOrigin, connectionOrigins = [], blobImages = false }: {
  assetOrigin?: string;
  connectionOrigins?: readonly string[];
  blobImages?: boolean;
} = {}) {
  const assets = assetOrigin ? 'https: ' + assetOrigin : 'https:';
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline' " + assets,
    "style-src 'unsafe-inline' " + assets,
    ['connect-src', 'https:', 'wss:', ...connectionOrigins].join(' '),
    'img-src data: ' + (blobImages ? 'blob: ' : '') + assets,
    'media-src data: blob: ' + assets,
    'font-src ' + (assetOrigin ? 'data: ' : '') + assets,
    'frame-src https:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}
