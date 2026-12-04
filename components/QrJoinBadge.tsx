import QRCode from "qrcode";

/**
 * The join QR for the TV footer. Always dark on white — phones struggle with
 * inverted codes, so it ignores the theme on purpose.
 */
export default function QrJoinBadge({ url }: { url: string }) {
  const qr = QRCode.create(url, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  let path = "";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (qr.modules.get(x, y)) path += `M${x} ${y}h1v1h-1z`;
    }
  }

  return (
    <div className="tv-join">
      <div className="tv-join-text">
        <p>Scan to join</p>
        <span>With your CODE account</span>
      </div>
      <div className="tv-qr">
        <svg viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" role="img" aria-label="QR code, scan to join">
          <path d={path} fill="#000000" />
        </svg>
      </div>
    </div>
  );
}
