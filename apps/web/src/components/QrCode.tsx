import qrcode from "qrcode-generator";
import { useMemo } from "react";

/** A QR code as inline SVG, made in the browser (nothing is sent anywhere). Always dark on white so scanners read it in any theme. */
export function QrCode({ text, size = 176, label }: { text: string; size?: number; label: string }) {
  const { n, path } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { n, path: d };
  }, [text]);
  const box = n + 8;
  return (
    <svg className="qr" role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${box} ${box}`} shapeRendering="crispEdges">
      <rect width={box} height={box} fill="#fff" />
      <path d={path} fill="#111" />
    </svg>
  );
}
