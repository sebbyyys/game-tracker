import type { LucideIcon } from "lucide-react";
import { Gamepad, Gamepad2, Library, Monitor } from "lucide-react";
import { siAndroid, siBattledotnet, siEa, siEpicgames, siGogdotcom, siIos, siItchdotio, siLinux, siMacos, siPlaystation, siSteam, siSteamdeck, siUbisoft } from "simple-icons";
import type { AutoIcon } from "@gt/core";

/** Brand marks come from simple-icons (CC0), imported one by one. Brands it doesn't carry get a plain lucide glyph, never a made-up logo. */
const BRAND: Partial<Record<AutoIcon, { title: string; path: string }>> = {
  steam: siSteam,
  steamdeck: siSteamdeck,
  epic: siEpicgames,
  gog: siGogdotcom,
  playstation: siPlaystation,
  ios: siIos,
  android: siAndroid,
  macos: siMacos,
  linux: siLinux,
  battlenet: siBattledotnet,
  ea: siEa,
  ubisoft: siUbisoft,
  itch: siItchdotio,
};

const GENERIC: Partial<Record<AutoIcon, LucideIcon>> = {
  windows: Monitor,
  xbox: Gamepad2,
  switch: Gamepad,
  gamepass: Library,
};

/** The built-in icon for a family, in the current text colour. */
export function BuiltinGlyph({ icon, size }: { icon: AutoIcon; size: number }) {
  const brand = BRAND[icon];
  if (brand) {
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" focusable="false" aria-hidden="true">
        <path d={brand.path} />
      </svg>
    );
  }
  const G = GENERIC[icon] ?? Gamepad2;
  return <G width={size} height={size} strokeWidth={1.75} focusable="false" aria-hidden="true" />;
}
